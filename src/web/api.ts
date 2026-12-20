import type {
  EvalBindingState,
  EvalEvidenceAnchor,
  EvalImportRunResponse,
  EvalOutcome,
  EvalSuiteResponse,
  EvalVariantSlot,
  HarnessSnapshot,
  HookContractRequest,
  HookContractResponse,
  HookDryRunRequest,
  HookDryRunResponse,
  ItemContentResponse,
  McpSchemaCostRequest,
  McpSchemaCostResponse,
  RubricCriterion,
  TranscriptRunTelemetry,
} from "../core/types.js";

let sessionToken: string | null = null;

function bootstrapTokenFromHash(): string | null {
  if (typeof window === "undefined") return null;
  const hash = window.location.hash;
  if (!hash || !hash.includes("token=")) return null;
  const params = new URLSearchParams(hash.slice(1));
  const token = params.get("token");
  if (token) {
    sessionToken = token;
    window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
  }
  return sessionToken;
}

export function getSessionToken(): string | null {
  if (sessionToken !== null) return sessionToken;
  return bootstrapTokenFromHash();
}

function authHeaders(): HeadersInit {
  const token = getSessionToken();
  if (!token) return {};
  return { Authorization: `Bearer ${token}` };
}

async function readErrorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const data = (await res.json()) as { error?: unknown };
    if (typeof data.error === "string" && data.error.trim().length > 0) {
      return `${data.error} (HTTP ${res.status})`;
    }
  } catch {
    return `${fallback} (HTTP ${res.status})`;
  }
  return `${fallback} (HTTP ${res.status})`;
}

export async function fetchSnapshot(params?: {
  cwd?: string;
  includeGlobal?: boolean;
}): Promise<HarnessSnapshot> {
  const qs = new URLSearchParams();
  if (params?.cwd !== undefined) {
    qs.set("cwd", params.cwd);
  }
  if (params?.includeGlobal !== undefined) {
    qs.set("includeGlobal", String(params.includeGlobal));
  }
  const query = qs.toString();
  const res = await fetch(query ? `/api/snapshot?${query}` : "/api/snapshot", {
    method: "GET",
    headers: authHeaders(),
    cache: "no-store",
  });
  if (!res.ok) {
    throw new Error(await readErrorMessage(res, "スキャン取得に失敗しました"));
  }
  return (await res.json()) as HarnessSnapshot;
}

export async function rescanSnapshot(params: {
  cwd: string;
  includeGlobal: boolean;
}): Promise<HarnessSnapshot> {
  const res = await fetch("/api/rescan", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...authHeaders(),
    },
    body: JSON.stringify(params),
    cache: "no-store",
  });
  if (!res.ok) {
    throw new Error(await readErrorMessage(res, "再スキャンに失敗しました"));
  }
  return (await res.json()) as HarnessSnapshot;
}

export async function fetchItemContent(params: {
  id: string;
  cwd: string;
  includeGlobal: boolean;
}): Promise<ItemContentResponse> {
  const qs = new URLSearchParams({
    id: params.id,
    cwd: params.cwd,
    includeGlobal: String(params.includeGlobal),
  });
  const res = await fetch(`/api/content?${qs.toString()}`, {
    method: "GET",
    headers: authHeaders(),
    cache: "no-store",
  });
  if (!res.ok) {
    throw new Error(await readErrorMessage(res, "本文取得に失敗しました"));
  }
  return (await res.json()) as ItemContentResponse;
}

export class StaleSnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StaleSnapshotError";
  }
}

export async function simulateHooksApi(req: HookDryRunRequest): Promise<HookDryRunResponse> {
  const res = await fetch("/api/simulate/hooks", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...authHeaders(),
    },
    body: JSON.stringify(req),
    cache: "no-store",
  });
  if (res.status === 409) {
    throw new StaleSnapshotError(await readErrorMessage(res, "スナップショットが古くなっています"));
  }
  if (!res.ok) {
    throw new Error(await readErrorMessage(res, "Hooks ドライランに失敗しました"));
  }
  return (await res.json()) as HookDryRunResponse;
}

export async function validateHookContractApi(
  req: HookContractRequest,
): Promise<HookContractResponse> {
  const res = await fetch("/api/simulate/hook-contract", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...authHeaders(),
    },
    body: JSON.stringify(req),
    cache: "no-store",
  });
  if (!res.ok) {
    throw new Error(await readErrorMessage(res, "Hook 契約検証に失敗しました"));
  }
  return (await res.json()) as HookContractResponse;
}

export async function simulateMcpTaxApi(req: McpSchemaCostRequest): Promise<McpSchemaCostResponse> {
  const res = await fetch("/api/simulate/mcp-tax", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...authHeaders(),
    },
    body: JSON.stringify(req),
    cache: "no-store",
  });
  if (res.status === 409) {
    throw new StaleSnapshotError(await readErrorMessage(res, "スナップショットが古くなっています"));
  }
  if (!res.ok) {
    throw new Error(await readErrorMessage(res, "MCP スキーマ計測に失敗しました"));
  }
  return (await res.json()) as McpSchemaCostResponse;
}

export async function fetchEvalSuiteApi(): Promise<EvalSuiteResponse> {
  const res = await fetch("/api/eval/suite", {
    method: "GET",
    headers: authHeaders(),
    cache: "no-store",
  });
  if (!res.ok) {
    throw new Error(await readErrorMessage(res, "Eval データの取得に失敗しました"));
  }
  return (await res.json()) as EvalSuiteResponse;
}

export async function pinEvalVariantApi(req: {
  expectedRevision: number;
  slot: EvalVariantSlot;
  snapshotId: string;
}): Promise<EvalSuiteResponse> {
  const res = await fetch("/api/eval/variants/pin", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeaders() },
    body: JSON.stringify(req),
    cache: "no-store",
  });
  if (res.status === 409) {
    throw new StaleSnapshotError(
      await readErrorMessage(res, "リビジョン競合または古いスナップショット"),
    );
  }
  if (!res.ok) {
    throw new Error(await readErrorMessage(res, "Variant 固定に失敗しました"));
  }
  return (await res.json()) as EvalSuiteResponse;
}

export async function importEvalRunApi(req: {
  expectedRevision: number;
  caseId: string;
  variant: EvalVariantSlot | null;
  bindingState: EvalBindingState;
  manifestHash: string | null;
  telemetry: TranscriptRunTelemetry;
}): Promise<EvalImportRunResponse> {
  const res = await fetch("/api/eval/runs/import", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeaders() },
    body: JSON.stringify(req),
    cache: "no-store",
  });
  if (res.status === 409) {
    throw new StaleSnapshotError(await readErrorMessage(res, "リビジョン競合が発生しました"));
  }
  if (!res.ok) {
    throw new Error(await readErrorMessage(res, "実行記録インポートに失敗しました"));
  }
  return (await res.json()) as EvalImportRunResponse;
}

export async function updateEvalRunApi(
  runId: string,
  req: {
    expectedRevision: number;
    caseId?: string;
    variant?: EvalVariantSlot | null;
    bindingState?: EvalBindingState;
    manifestHash?: string | null;
    outcome?: EvalOutcome;
    evidenceAnchors?: EvalEvidenceAnchor[];
    failureTags?: string[];
    rootCauseNote?: string;
    rubricVersion?: number | null;
    rubricChecks?: Record<string, boolean | null>;
  },
): Promise<EvalSuiteResponse> {
  const res = await fetch(`/api/eval/runs/${encodeURIComponent(runId)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", ...authHeaders() },
    body: JSON.stringify(req),
    cache: "no-store",
  });
  if (res.status === 409) {
    throw new StaleSnapshotError(await readErrorMessage(res, "リビジョン競合が発生しました"));
  }
  if (!res.ok) {
    throw new Error(await readErrorMessage(res, "実行記録の更新に失敗しました"));
  }
  return (await res.json()) as EvalSuiteResponse;
}

export async function deleteEvalRunApi(
  runId: string,
  expectedRevision: number,
): Promise<EvalSuiteResponse> {
  const res = await fetch(`/api/eval/runs/${encodeURIComponent(runId)}`, {
    method: "DELETE",
    headers: { "Content-Type": "application/json", ...authHeaders() },
    body: JSON.stringify({ expectedRevision }),
    cache: "no-store",
  });
  if (res.status === 409) {
    throw new StaleSnapshotError(await readErrorMessage(res, "リビジョン競合が発生しました"));
  }
  if (!res.ok) {
    throw new Error(await readErrorMessage(res, "実行記録の削除に失敗しました"));
  }
  return (await res.json()) as EvalSuiteResponse;
}

export async function createRubricVersionApi(req: {
  expectedRevision: number;
  criteria: RubricCriterion[];
}): Promise<EvalSuiteResponse> {
  const res = await fetch("/api/eval/rubrics", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeaders() },
    body: JSON.stringify(req),
    cache: "no-store",
  });
  if (res.status === 409) {
    throw new StaleSnapshotError(await readErrorMessage(res, "リビジョン競合が発生しました"));
  }
  if (!res.ok) {
    throw new Error(await readErrorMessage(res, "Rubric 保存に失敗しました"));
  }
  return (await res.json()) as EvalSuiteResponse;
}
