import type {
  HarnessSnapshot,
  HookContractRequest,
  HookContractResponse,
  HookDryRunRequest,
  HookDryRunResponse,
  ItemContentResponse,
  McpSchemaCostRequest,
  McpSchemaCostResponse,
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
    // Fallback to HTTP status message.
  }
  return `${fallback} (HTTP ${res.status})`;
}

export async function fetchSnapshot(params: {
  cwd: string;
  includeGlobal: boolean;
}): Promise<HarnessSnapshot> {
  const qs = new URLSearchParams({
    cwd: params.cwd,
    includeGlobal: String(params.includeGlobal),
  });
  const res = await fetch(`/api/snapshot?${qs.toString()}`, {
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
