import type { StepKind, Workflow } from "../types/workflow";
import { stepKindOrder } from "../data/stepKinds";
import { MAX_ATTEMPTS } from "../utils/validateWorkflow";
import { buildCodexRunnerPack } from "./exportCodexRunnerPack";

export const turnErrors = {
  "invalid-verdict": "判定の形式エラー",
  incomplete: "応答が未完了",
  timeout: "時間切れ",
  sdk: "SDK の実行エラー",
  artifact: "成果物の保存エラー",
};

export type RunTurn = {
  error?: keyof typeof turnErrors;
  modelPass?: boolean;
  unit: number;
  step: number;
  kind: StepKind | "judge";
  attempt: number;
  status: "PASS" | "FAIL" | "DONE" | "ERROR";
  evidence: "passed" | "missing" | "failed" | "stale" | "none";
  truncated: boolean;
  inputTokens: number | null;
  outputTokens: number | null;
  durationMs: number;
};

export type RunReport = {
  formatVersion: 1;
  generator: "harness-studio-runner";
  packDigest: string;
  status: "COMPLETED" | "FAILED" | "UNRESOLVED" | "ERROR";
  turns: RunTurn[];
};

// Mirrors the runner's hash of the actual manifest, engine and ordered prompts.
// It identifies comparable pack contents, not the task, model or target repo.
export async function packDigest(workflow: Workflow): Promise<string | null> {
  if (!globalThis.crypto?.subtle) return null;
  const { files } = buildCodexRunnerPack(workflow);
  const source = JSON.stringify([
    files.find((file) => file.path === "manifest.json")?.content,
    files.find((file) => file.path === "run.mjs")?.content,
    ...files.filter((file) => file.path.startsWith("prompts/")).map((file) => file.content),
  ]);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(source));
  return Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, "0")).join("");
}

const count = (n: unknown): n is number =>
  typeof n === "number" && Number.isSafeInteger(n) && n >= 0;

function isTurn(value: unknown): value is RunTurn {
  if (!value || typeof value !== "object") return false;
  const row = value as RunTurn;
  const gate = row.kind === "judge" || row.kind === "gate";
  if (row.error !== undefined) {
    if (row.status !== "ERROR" || typeof row.error !== "string") return false;
    if (!Object.prototype.hasOwnProperty.call(turnErrors, row.error)) return false;
  }
  if (row.modelPass !== undefined) {
    if (!gate || typeof row.modelPass !== "boolean") return false;
    const passed = row.modelPass && ["none", "passed"].includes(row.evidence);
    if (row.status !== "ERROR" && passed !== (row.status === "PASS")) return false;
  }
  if (row.evidence !== "none") {
    if (row.kind !== "gate") return false;
    if (!["passed", "missing", "failed", "stale"].includes(row.evidence)) return false;
    if (row.status === "PASS" && row.evidence !== "passed") return false;
  }
  return (
    [...stepKindOrder, "judge"].includes(row.kind) &&
    count(row.unit) &&
    row.unit > 0 &&
    count(row.attempt) &&
    row.attempt >= 1 &&
    row.attempt <= MAX_ATTEMPTS &&
    count(row.step) &&
    (row.step === 0) === (row.kind === "judge") &&
    (row.status === "ERROR" ||
      (gate ? ["PASS", "FAIL"].includes(row.status) : row.status === "DONE")) &&
    typeof row.truncated === "boolean" &&
    count(row.durationMs) &&
    [row.inputTokens, row.outputTokens].every((n) => n === null || count(n))
  );
}

export function parseRunReport(text: string): RunReport | null {
  let report: RunReport;
  try {
    report = JSON.parse(text);
  } catch {
    return null;
  }
  if (
    report?.formatVersion !== 1 ||
    report.generator !== "harness-studio-runner" ||
    typeof report.packDigest !== "string" ||
    !/^[a-f0-9]{64}$/.test(report.packDigest) ||
    !Array.isArray(report.turns) ||
    !report.turns.length ||
    !report.turns.every(isTurn)
  )
    return null;
  // FAIL may restart only the same unit. An execution ERROR is terminal.
  for (const [index, row] of report.turns.entries()) {
    const prev = report.turns[index - 1];
    if (!prev) {
      if (row.unit !== 1 || row.step !== 1 || row.attempt !== 1) return null;
    } else if (prev.status === "ERROR") return null;
    else if (prev.status === "FAIL") {
      if (row.unit !== prev.unit || row.step !== 1 || row.attempt !== prev.attempt + 1) return null;
    } else if (row.unit === prev.unit) {
      if (
        prev.kind === "judge" ||
        row.attempt !== prev.attempt ||
        (row.step !== 0 && row.step !== prev.step + 1)
      )
        return null;
    } else if (row.unit !== prev.unit + 1 || row.step !== 1 || row.attempt !== 1) return null;
  }
  const last = report.turns[report.turns.length - 1];
  if (report.status === "COMPLETED" && ["PASS", "DONE"].includes(last.status)) return report;
  if (report.status === "ERROR" && last.status === "ERROR") return report;
  if ((report.status === "UNRESOLVED" || report.status === "FAILED") && last.status === "FAIL")
    return report;
  return null;
}

export function summarize({ turns }: RunReport) {
  return {
    retries: new Set(turns.filter((t) => t.attempt > 1).map((t) => t.unit + "-" + t.attempt)).size,
    failures: turns.filter((t) => t.status === "FAIL").length,
    durationMs: turns.reduce((total, t) => total + t.durationMs, 0),
    tokens: turns.reduce<number | null>(
      (total, t) =>
        total === null || t.inputTokens === null || t.outputTokens === null
          ? null
          : total + t.inputTokens + t.outputTokens,
      0,
    ),
  };
}
