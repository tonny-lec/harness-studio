import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type {
  EvalBindingState,
  EvalEvidenceAnchor,
  EvalOutcome,
  EvalRunRecord,
  EvalSuiteState,
  EvalVariantSlot,
  HarnessManifest,
  RubricCriterion,
  TranscriptRunTelemetry,
  TranscriptStepSummary,
} from "../core/types.js";

export const MAX_RUNS = 500;
export const MAX_RUBRIC_VERSIONS = 50;
export const MAX_CRITERIA_PER_VERSION = 50;
export const MAX_TAGS_PER_RUN = 20;
export const MAX_TAG_LEN = 64;
export const MAX_NOTE_LEN = 4_000;
export const MAX_ANCHORS_PER_RUN = 20;
export const MAX_PERSISTED_STEPS = 400;
export const MAX_CASE_ID_LEN = 80;
export const MAX_FILE_NAME_LEN = 160;

export class RevisionConflictError extends Error {
  constructor(expected: number, actual: number) {
    super(
      `リビジョン競合が発生しました (期待: ${expected}, 現在: ${actual})。再読込してください。`,
    );
    this.name = "RevisionConflictError";
  }
}

export class EvalValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EvalValidationError";
  }
}

export class EvalNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EvalNotFoundError";
  }
}

function isRecord(val: unknown): val is Record<string, unknown> {
  return val !== null && typeof val === "object" && !Array.isArray(val);
}

function asNonNegInt(val: unknown, field: string): number {
  if (typeof val !== "number" || !Number.isFinite(val) || val < 0) {
    throw new EvalValidationError(`${field} は 0 以上の数値である必要があります。`);
  }
  return Math.floor(val);
}

function asNullableNonNegInt(val: unknown): number | null {
  if (val === null || val === undefined) return null;
  if (typeof val !== "number" || !Number.isFinite(val) || val < 0) return null;
  return Math.floor(val);
}

function sanitizeString(val: unknown, maxLen: number, fallback = ""): string {
  if (typeof val !== "string") return fallback;
  return val.slice(0, maxLen);
}

function sanitizeStepSummary(raw: unknown): TranscriptStepSummary {
  if (!isRecord(raw)) {
    throw new EvalValidationError("step summary はオブジェクトである必要があります。");
  }
  const lineNumber = asNonNegInt(raw.lineNumber, "step.lineNumber");
  const stepIndex =
    raw.stepIndex === null || raw.stepIndex === undefined
      ? null
      : asNonNegInt(raw.stepIndex, "step.stepIndex");
  const toolNames = Array.isArray(raw.toolNames)
    ? raw.toolNames
        .filter((t): t is string => typeof t === "string" && t.length > 0)
        .slice(0, 20)
        .map((t) => t.slice(0, 80))
    : [];
  const truncatedFields = Array.isArray(raw.truncatedFields)
    ? raw.truncatedFields
        .filter((t): t is string => typeof t === "string" && t.length > 0)
        .slice(0, 12)
        .map((t) => t.slice(0, 64))
    : [];
  // Strictly allowlisted metadata ONLY; raw content/thinking/args/output are never retained.
  return {
    lineNumber,
    stepIndex,
    source: sanitizeString(raw.source, 40, "UNKNOWN"),
    type: sanitizeString(raw.type, 64, "UNKNOWN"),
    status: typeof raw.status === "string" ? raw.status.slice(0, 40) : null,
    createdAt: typeof raw.createdAt === "string" ? raw.createdAt.slice(0, 40) : null,
    model: typeof raw.model === "string" ? raw.model.slice(0, 80) : null,
    inputTokens: asNullableNonNegInt(raw.inputTokens),
    cacheReadTokens: asNullableNonNegInt(raw.cacheReadTokens),
    outputTokens: asNullableNonNegInt(raw.outputTokens),
    toolNames,
    exitCode:
      typeof raw.exitCode === "number" && Number.isFinite(raw.exitCode)
        ? Math.trunc(raw.exitCode)
        : null,
    truncatedFields,
  };
}

export function sanitizeTelemetry(raw: unknown): TranscriptRunTelemetry {
  if (!isRecord(raw)) {
    throw new EvalValidationError("telemetry オブジェクトが必須です。");
  }
  const sha = typeof raw.transcriptSha256 === "string" ? raw.transcriptSha256.trim() : "";
  if (!/^[0-9a-f]{64}$/i.test(sha)) {
    throw new EvalValidationError("transcriptSha256 は 64 桁の 16 進文字列である必要があります。");
  }
  const rawSteps = Array.isArray(raw.steps) ? raw.steps : [];
  if (rawSteps.length > MAX_PERSISTED_STEPS) {
    throw new EvalValidationError(
      `保存可能なステップ摘要の上限 (${MAX_PERSISTED_STEPS}) を超過しています。`,
    );
  }
  const models = Array.isArray(raw.models)
    ? Array.from(
        new Set(
          raw.models
            .filter((m): m is string => typeof m === "string" && m.trim().length > 0)
            .map((m) => m.trim().slice(0, 80)),
        ),
      ).slice(0, 10)
    : [];

  return {
    transcriptSha256: sha.toLowerCase(),
    fileName: sanitizeString(raw.fileName, MAX_FILE_NAME_LEN, "transcript.jsonl"),
    byteSize: asNonNegInt(raw.byteSize, "telemetry.byteSize"),
    totalLines: asNonNegInt(raw.totalLines, "telemetry.totalLines"),
    malformedLines: asNonNegInt(raw.malformedLines ?? 0, "telemetry.malformedLines"),
    skippedOversizedLines: asNonNegInt(
      raw.skippedOversizedLines ?? 0,
      "telemetry.skippedOversizedLines",
    ),
    truncatedStepCount: asNonNegInt(raw.truncatedStepCount ?? 0, "telemetry.truncatedStepCount"),
    models,
    inputTokens: asNullableNonNegInt(raw.inputTokens),
    cacheReadTokens: asNullableNonNegInt(raw.cacheReadTokens),
    outputTokens: asNullableNonNegInt(raw.outputTokens),
    toolCallCount: asNonNegInt(raw.toolCallCount ?? 0, "telemetry.toolCallCount"),
    nonZeroExitCount: asNonNegInt(raw.nonZeroExitCount ?? 0, "telemetry.nonZeroExitCount"),
    observedElapsedMs: asNullableNonNegInt(raw.observedElapsedMs),
    steps: rawSteps.map(sanitizeStepSummary),
  };
}

export function sanitizeOutcome(raw: unknown): EvalOutcome {
  if (raw === "unjudged" || raw === "pass" || raw === "fail" || raw === "inconclusive") {
    return raw;
  }
  throw new EvalValidationError("無効な outcome 値です。");
}

export function sanitizeVariant(raw: unknown): EvalVariantSlot | null {
  if (raw === null || raw === undefined || raw === "") return null;
  if (raw === "A" || raw === "B") return raw;
  throw new EvalValidationError("variant は A / B / null のいずれかです。");
}

export function sanitizeBindingState(raw: unknown): EvalBindingState {
  if (raw === "unbound" || raw === "manually_attested" || raw === "verified_at_capture") {
    return raw;
  }
  return "unbound";
}

export function sanitizeTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) {
    throw new EvalValidationError("failureTags は配列である必要があります。");
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const cleaned = item.trim().slice(0, MAX_TAG_LEN);
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned);
    if (out.length >= MAX_TAGS_PER_RUN) break;
  }
  return out;
}

export function sanitizeAnchors(raw: unknown): EvalEvidenceAnchor[] {
  if (!Array.isArray(raw)) {
    throw new EvalValidationError("evidenceAnchors は配列である必要があります。");
  }
  return raw.slice(0, MAX_ANCHORS_PER_RUN).map((item) => {
    if (!isRecord(item)) {
      throw new EvalValidationError("evidenceAnchor はオブジェクトである必要があります。");
    }
    const sha = typeof item.transcriptSha256 === "string" ? item.transcriptSha256.trim() : "";
    if (!/^[0-9a-f]{64}$/i.test(sha)) {
      throw new EvalValidationError("anchor.transcriptSha256 が不正です。");
    }
    return {
      transcriptSha256: sha.toLowerCase(),
      lineNumber: asNonNegInt(item.lineNumber, "anchor.lineNumber"),
      stepIndex:
        item.stepIndex === null || item.stepIndex === undefined
          ? null
          : asNonNegInt(item.stepIndex, "anchor.stepIndex"),
      summary: sanitizeString(item.summary, 200),
    };
  });
}

export function sanitizeCriteriaInput(raw: unknown): RubricCriterion[] {
  if (!Array.isArray(raw)) {
    throw new EvalValidationError("criteria は配列である必要があります。");
  }
  if (raw.length > MAX_CRITERIA_PER_VERSION) {
    throw new EvalValidationError(
      `Rubric 項目上限 (${MAX_CRITERIA_PER_VERSION}) を超過しています。`,
    );
  }
  return raw.map((item) => {
    if (!isRecord(item) || typeof item.title !== "string" || item.title.trim().length === 0) {
      throw new EvalValidationError("各 Rubric 項目には空でない title が必要です。");
    }
    const id =
      typeof item.id === "string" && /^crit_[a-zA-Z0-9_-]{4,32}$/.test(item.id)
        ? item.id
        : `crit_${crypto.randomBytes(6).toString("hex")}`;
    return {
      id,
      title: item.title.trim().slice(0, 140),
      ...(typeof item.promotedFromTag === "string" && item.promotedFromTag.trim()
        ? { promotedFromTag: item.promotedFromTag.trim().slice(0, MAX_TAG_LEN) }
        : {}),
      active: item.active !== false,
    };
  });
}

export class EvalStore {
  private readonly evalStorageRoot: string;
  private readonly repoRoot: string;
  private initialized: { repoHash: string; repoDir: string; suitePath: string } | null = null;
  private writeQueue: Promise<unknown> = Promise.resolve();

  constructor(options: { repoRoot: string; evalStorageRoot?: string }) {
    this.repoRoot = options.repoRoot;
    this.evalStorageRoot =
      options.evalStorageRoot ?? path.join(os.homedir(), ".harness-studio", "evals");
  }

  private async resolvePaths(): Promise<{ repoHash: string; repoDir: string; suitePath: string }> {
    if (this.initialized) return this.initialized;
    let canonicalRepo: string;
    try {
      canonicalRepo = await fs.realpath(this.repoRoot);
    } catch {
      canonicalRepo = path.resolve(this.repoRoot);
    }
    const repoHash = crypto
      .createHash("sha256")
      .update(canonicalRepo, "utf8")
      .digest("hex")
      .slice(0, 16);
    const repoDir = path.join(this.evalStorageRoot, repoHash);
    const suitePath = path.join(repoDir, "suite.json");
    this.initialized = { repoHash, repoDir, suitePath };
    return this.initialized;
  }

  async getStorageDisplayPath(): Promise<string> {
    const { repoHash } = await this.resolvePaths();
    return `~/.harness-studio/evals/${repoHash}`;
  }

  private async assertNoSymlinkOrForeignOwner(
    targetPath: string,
    mustExist: boolean,
  ): Promise<void> {
    let stat;
    try {
      stat = await fs.lstat(targetPath);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT" && !mustExist) {
        return;
      }
      throw err;
    }
    if (stat.isSymbolicLink()) {
      throw new EvalValidationError(
        `セキュリティ境界エラー: 管理対象パスにシンボリックリンクは許可されません (${path.basename(targetPath)})。`,
      );
    }
    if (typeof process.getuid === "function" && stat.uid !== process.getuid()) {
      throw new EvalValidationError(
        `セキュリティ境界エラー: 管理対象パスの所有者が現在のユーザーと一致しません。`,
      );
    }
  }

  private async ensureSafeStorageDir(repoDir: string, suitePath: string): Promise<void> {
    const rootParent = path.dirname(this.evalStorageRoot);
    await this.assertNoSymlinkOrForeignOwner(rootParent, false);
    await this.assertNoSymlinkOrForeignOwner(this.evalStorageRoot, false);
    await fs.mkdir(this.evalStorageRoot, { recursive: true, mode: 0o700 });
    await this.assertNoSymlinkOrForeignOwner(this.evalStorageRoot, true);

    await this.assertNoSymlinkOrForeignOwner(repoDir, false);
    await fs.mkdir(repoDir, { recursive: true, mode: 0o700 });
    await this.assertNoSymlinkOrForeignOwner(repoDir, true);
    if (process.platform !== "win32") {
      await fs.chmod(this.evalStorageRoot, 0o700).catch(() => undefined);
      await fs.chmod(repoDir, 0o700);
    }
    await this.assertNoSymlinkOrForeignOwner(suitePath, false);
  }

  private emptySuite(repoHash: string): EvalSuiteState {
    return {
      schemaVersion: 1,
      repoHash,
      revision: 0,
      updatedAt: new Date().toISOString(),
      pinnedVariants: { A: null, B: null },
      rubricVersions: [],
      runs: [],
    };
  }

  async readSuite(): Promise<EvalSuiteState> {
    const { repoHash, repoDir, suitePath } = await this.resolvePaths();
    await this.assertNoSymlinkOrForeignOwner(this.evalStorageRoot, false);
    await this.assertNoSymlinkOrForeignOwner(repoDir, false);
    await this.assertNoSymlinkOrForeignOwner(suitePath, false);

    try {
      const raw = await fs.readFile(suitePath, "utf8");
      const parsed = JSON.parse(raw) as EvalSuiteState;
      if (!isRecord(parsed) || parsed.schemaVersion !== 1 || !Array.isArray(parsed.runs)) {
        return this.emptySuite(repoHash);
      }
      return parsed;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") {
        return this.emptySuite(repoHash);
      }
      throw err;
    }
  }

  private async mutateSuite<T>(
    expectedRevision: number,
    mutator: (draft: EvalSuiteState) => T,
  ): Promise<{ suite: EvalSuiteState; result: T }> {
    const run = async () => {
      const { repoDir, suitePath } = await this.resolvePaths();
      await this.ensureSafeStorageDir(repoDir, suitePath);

      const current = await this.readSuite();
      if (current.revision !== expectedRevision) {
        throw new RevisionConflictError(expectedRevision, current.revision);
      }

      const result = mutator(current);
      current.revision += 1;
      current.updatedAt = new Date().toISOString();

      const tmpPath = path.join(repoDir, `suite.${crypto.randomBytes(6).toString("hex")}.tmp`);
      const serialized = `${JSON.stringify(current, null, 2)}\n`;
      const fh = await fs.open(tmpPath, "wx", 0o600);
      try {
        await fh.writeFile(serialized, "utf8");
        await fh.sync();
      } catch (err) {
        await fh.close().catch(() => undefined);
        await fs.unlink(tmpPath).catch(() => undefined);
        throw err;
      }
      await fh.close();
      await fs.rename(tmpPath, suitePath);
      if (process.platform !== "win32") {
        await fs.chmod(suitePath, 0o600);
      }
      return { suite: current, result };
    };

    const next = this.writeQueue.then(run, run);
    this.writeQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  async pinVariant(params: {
    expectedRevision: number;
    slot: EvalVariantSlot;
    manifest: HarnessManifest;
  }): Promise<EvalSuiteState> {
    const { suite } = await this.mutateSuite(params.expectedRevision, (draft) => {
      draft.pinnedVariants[params.slot] = params.manifest;
    });
    return suite;
  }

  async importRun(params: {
    expectedRevision: number;
    caseId: string;
    variant: EvalVariantSlot | null;
    bindingState: EvalBindingState;
    manifestHash: string | null;
    telemetry: TranscriptRunTelemetry;
  }): Promise<{ suite: EvalSuiteState; runId: string; deduplicated: boolean }> {
    const caseId = params.caseId.trim().slice(0, MAX_CASE_ID_LEN);
    if (!caseId) {
      throw new EvalValidationError("caseId は必須です。");
    }

    const current = await this.readSuite();
    if (current.revision !== params.expectedRevision) {
      throw new RevisionConflictError(params.expectedRevision, current.revision);
    }
    const existing = current.runs.find(
      (r) =>
        r.caseId === caseId &&
        r.variant === params.variant &&
        r.telemetry.transcriptSha256 === params.telemetry.transcriptSha256,
    );
    if (existing) {
      return { suite: current, runId: existing.id, deduplicated: true };
    }

    const { suite, result } = await this.mutateSuite(params.expectedRevision, (draft) => {
      if (draft.runs.length >= MAX_RUNS) {
        throw new EvalValidationError(`保存可能な実行記録上限 (${MAX_RUNS}) を超過しています。`);
      }
      const now = new Date().toISOString();
      const id = `run_${crypto.randomBytes(8).toString("hex")}`;
      const latestRubric =
        draft.rubricVersions.length > 0
          ? draft.rubricVersions[draft.rubricVersions.length - 1].version
          : null;
      const record: EvalRunRecord = {
        id,
        caseId,
        variant: params.variant,
        bindingState: params.bindingState,
        manifestHash: params.manifestHash,
        importedAt: now,
        telemetry: params.telemetry,
        outcome: "unjudged",
        evidenceAnchors: [],
        failureTags: [],
        rootCauseNote: "",
        rubricVersion: latestRubric,
        rubricChecks: {},
        updatedAt: now,
      };
      draft.runs.push(record);
      return id;
    });
    return { suite, runId: result, deduplicated: false };
  }

  async updateRun(params: {
    expectedRevision: number;
    runId: string;
    patch: {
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
    };
  }): Promise<EvalSuiteState> {
    const { suite } = await this.mutateSuite(params.expectedRevision, (draft) => {
      const target = draft.runs.find((r) => r.id === params.runId);
      if (!target) {
        throw new EvalNotFoundError(`実行記録が見つかりません: ${params.runId}`);
      }
      const p = params.patch;
      if (p.caseId !== undefined) {
        const cleaned = p.caseId.trim().slice(0, MAX_CASE_ID_LEN);
        if (!cleaned) throw new EvalValidationError("caseId は空にできません。");
        target.caseId = cleaned;
      }
      if (p.variant !== undefined) target.variant = p.variant;
      if (p.bindingState !== undefined) target.bindingState = p.bindingState;
      if (p.manifestHash !== undefined) target.manifestHash = p.manifestHash;
      if (p.outcome !== undefined) target.outcome = p.outcome;
      if (p.evidenceAnchors !== undefined) target.evidenceAnchors = p.evidenceAnchors;
      if (p.failureTags !== undefined) target.failureTags = p.failureTags;
      if (p.rootCauseNote !== undefined) {
        target.rootCauseNote = p.rootCauseNote.slice(0, MAX_NOTE_LEN);
      }
      if (p.rubricVersion !== undefined) target.rubricVersion = p.rubricVersion;
      if (p.rubricChecks !== undefined) {
        const sanitizedChecks: Record<string, boolean | null> = {};
        for (const [k, v] of Object.entries(p.rubricChecks).slice(0, MAX_CRITERIA_PER_VERSION)) {
          if (typeof v === "boolean" || v === null) {
            sanitizedChecks[k.slice(0, 40)] = v;
          }
        }
        target.rubricChecks = sanitizedChecks;
      }
      target.updatedAt = new Date().toISOString();
    });
    return suite;
  }

  async deleteRun(params: { expectedRevision: number; runId: string }): Promise<EvalSuiteState> {
    const { suite } = await this.mutateSuite(params.expectedRevision, (draft) => {
      const idx = draft.runs.findIndex((r) => r.id === params.runId);
      if (idx === -1) {
        throw new EvalNotFoundError(`実行記録が見つかりません: ${params.runId}`);
      }
      draft.runs.splice(idx, 1);
    });
    return suite;
  }

  async createRubricVersion(params: {
    expectedRevision: number;
    criteria: RubricCriterion[];
  }): Promise<EvalSuiteState> {
    const { suite } = await this.mutateSuite(params.expectedRevision, (draft) => {
      if (draft.rubricVersions.length >= MAX_RUBRIC_VERSIONS) {
        throw new EvalValidationError(
          `Rubric バージョン上限 (${MAX_RUBRIC_VERSIONS}) を超過しています。`,
        );
      }
      const nextVer =
        draft.rubricVersions.length > 0
          ? Math.max(...draft.rubricVersions.map((v) => v.version)) + 1
          : 1;
      draft.rubricVersions.push({
        version: nextVer,
        createdAt: new Date().toISOString(),
        criteria: params.criteria,
      });
    });
    return suite;
  }
}
