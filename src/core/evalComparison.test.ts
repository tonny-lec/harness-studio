import { describe, expect, it } from "vitest";
import {
  buildEvalExportJson,
  buildEvalExportMarkdown,
  computeAbComparison,
  computeFailureModePareto,
  diffHarnessManifests,
} from "./evalComparison.js";
import type { EvalRunRecord, EvalSuiteState, HarnessManifest } from "./types.js";

function makeManifest(
  hash: string,
  budget: number,
  extra: HarnessManifest["items"] = [],
): HarnessManifest {
  return {
    manifestVersion: 1,
    manifestHash: hash,
    adapterId: "agy",
    repoName: "repo",
    targetCwd: ".",
    includeGlobal: true,
    coverageStatus: "complete",
    budgetCapTokens: 20_000,
    budgetUsedTokens: budget,
    items: [
      {
        id: "r1",
        category: "rule",
        name: "AGENTS.md",
        displayPath: "AGENTS.md",
        scope: "workspace",
        status: "loaded",
        disclosure: "always_on",
        bytes: 1000,
        expandedBytes: 1000,
        truncated: false,
        estimatedTokens: 300,
        budgetDisposition: "inline",
        contentDigest: "aaa",
      },
      ...extra,
    ],
  };
}

function makeRun(
  id: string,
  caseId: string,
  variant: "A" | "B" | null,
  outcome: EvalRunRecord["outcome"],
  opts?: Partial<EvalRunRecord> & {
    model?: string;
    inputTokens?: number | null;
    truncated?: number;
    toolCallCount?: number;
    nonZeroExitCount?: number;
  },
): EvalRunRecord {
  return {
    id,
    caseId,
    variant,
    bindingState: variant ? "manually_attested" : "unbound",
    manifestHash: opts?.manifestHash ?? null,
    importedAt: "2026-12-20T00:00:00Z",
    telemetry: {
      transcriptSha256: "a".repeat(64),
      fileName: "t.jsonl",
      byteSize: 100,
      totalLines: 2,
      malformedLines: 0,
      skippedOversizedLines: 0,
      truncatedStepCount: opts?.truncated ?? 0,
      models: opts?.model ? [opts.model] : ["m1"],
      inputTokens: opts?.inputTokens !== undefined ? opts.inputTokens : 1000,
      cacheReadTokens: 200,
      outputTokens: 100,
      toolCallCount: opts?.toolCallCount ?? 2,
      nonZeroExitCount: opts?.nonZeroExitCount ?? 0,
      observedElapsedMs: 5000,
      steps: [],
    },
    outcome,
    evidenceAnchors: [],
    failureTags: opts?.failureTags ?? [],
    rootCauseNote: opts?.rootCauseNote ?? "",
    rubricVersion: opts?.rubricVersion ?? 1,
    rubricChecks: {},
    updatedAt: opts?.updatedAt ?? "2026-12-20T00:00:00Z",
  };
}

describe("evalComparison", () => {
  it("diffs harness manifests accurately", () => {
    const a = makeManifest("h1", 1000, [
      {
        id: "old",
        category: "rule",
        name: "old.md",
        displayPath: "old.md",
        scope: "workspace",
        status: "loaded",
        disclosure: "always_on",
        bytes: 500,
        expandedBytes: 500,
        truncated: false,
        estimatedTokens: 150,
        budgetDisposition: "inline",
        contentDigest: "111",
      },
    ]);
    const b = makeManifest("h2", 850, [
      {
        id: "new",
        category: "hook",
        name: "hooks.json",
        displayPath: ".agents/hooks.json",
        scope: "workspace",
        status: "loaded",
        disclosure: "lifecycle",
        bytes: 200,
        expandedBytes: 200,
        truncated: false,
        estimatedTokens: null,
        budgetDisposition: "not_applicable",
        contentDigest: "222",
      },
    ]);
    const diff = diffHarnessManifests(a, b);
    expect(diff.budgetDeltaTokens).toBe(-150);
    expect(diff.scopeMismatch).toBe(false);
    expect(diff.entries.map((e) => e.kind)).toEqual(expect.arrayContaining(["removed", "added"]));
  });

  it("computes 2x2 matrix, funnel, confounders, coverage deltas, and regression-first order", () => {
    const suite: EvalSuiteState = {
      schemaVersion: 1,
      repoHash: "r",
      revision: 1,
      updatedAt: "2026-12-20T00:00:00Z",
      pinnedVariants: { A: makeManifest("a", 100), B: makeManifest("b", 90) },
      rubricVersions: [],
      runs: [
        makeRun("1a", "c1", "A", "pass", { manifestHash: "a", inputTokens: 1000 }),
        makeRun("1b", "c1", "B", "fail", {
          manifestHash: "b",
          inputTokens: 1200,
          failureTags: ["rule_ignored", "loop"],
        }),
        makeRun("2a", "c2", "A", "fail", { manifestHash: "a", inputTokens: null }),
        makeRun("2b", "c2", "B", "pass", {
          manifestHash: "b",
          inputTokens: 900,
          model: "m2",
          truncated: 1,
        }),
        makeRun("3a", "c3", "A", "pass", { manifestHash: "a" }),
        makeRun("3b", "c3", "B", "inconclusive", { manifestHash: "b" }),
        makeRun("4a", "c4", "A", "fail", { manifestHash: "a", failureTags: ["rule_ignored"] }),
      ],
    };

    const report = computeAbComparison(suite);
    expect(report.isSmallSample).toBe(true);
    expect(report.totalUniqueCases).toBe(4);
    expect(report.pairedCount).toBe(2);
    expect(report.staleManifestCount).toBe(0);
    expect(report.unjudgedOrInconclusiveCount).toBe(1);
    expect(report.oneSidedMissingCount).toBe(1);
    expect(report.matrix).toEqual({ improved: 1, regressed: 1, bothPass: 0, bothFail: 0 });
    expect(report.pairs[0].caseId).toBe("c1");
    expect(report.pairs[0].category).toBe("regressed");
    expect(report.confounderCounts.modelMismatch).toBe(1);
    expect(report.confounderCounts.truncatedLogs).toBe(1);
    expect(report.metricDeltas.inputTokens).toEqual({ avgDelta: 200, coverage: 1 });
  });

  it("counts distinct failed cases in Pareto and redacts sensitive notes by default on export", () => {
    const suite: EvalSuiteState = {
      schemaVersion: 1,
      repoHash: "r",
      revision: 1,
      updatedAt: "2026-12-20T00:00:00Z",
      pinnedVariants: { A: null, B: null },
      rubricVersions: [],
      runs: [
        makeRun("1a", "c1", "A", "fail", {
          failureTags: ["t1", "t2"],
          rootCauseNote: "SECRET_NOTE",
        }),
        makeRun("1b", "c1", "B", "fail", { failureTags: ["t1"] }),
        makeRun("2a", "c2", "A", "fail", { failureTags: ["t1"] }),
      ],
    };

    const pareto = computeFailureModePareto(suite.runs);
    expect(pareto[0]).toEqual({ tag: "t1", failedCaseCount: 2, totalFailedCases: 2 });
    expect(pareto[1]).toEqual({ tag: "t2", failedCaseCount: 1, totalFailedCases: 2 });

    const defaultJson = buildEvalExportJson(suite, { includeSensitiveNotes: false });
    expect(defaultJson).not.toContain("SECRET_NOTE");
    expect(defaultJson).not.toContain("failureTags");

    const fullMd = buildEvalExportMarkdown(suite, { includeSensitiveNotes: true });
    expect(fullMd).toContain("SECRET_NOTE");
  });

  it("excludes runs with mismatched manifestHash when variants are pinned", () => {
    const suite: EvalSuiteState = {
      schemaVersion: 1,
      repoHash: "r",
      revision: 2,
      updatedAt: "2026-12-20T00:00:00Z",
      pinnedVariants: { A: makeManifest("a", 100), B: makeManifest("b_v2", 85) },
      rubricVersions: [],
      runs: [
        makeRun("1a", "c1", "A", "pass", { manifestHash: "a" }),
        makeRun("1b_old", "c1", "B", "fail", { manifestHash: "b" }),
        makeRun("2a", "c2", "A", "fail", { manifestHash: "a" }),
        makeRun("2b_old", "c2", "B", "fail", {
          manifestHash: "b",
          updatedAt: "2026-12-20T00:00:00Z",
        }),
        makeRun("2b_new", "c2", "B", "pass", {
          manifestHash: "b_v2",
          updatedAt: "2026-12-20T00:01:00Z",
        }),
      ],
    };

    const report = computeAbComparison(suite);
    expect(report.totalUniqueCases).toBe(2);
    expect(report.pairedCount).toBe(1);
    expect(report.staleManifestCount).toBe(1);
    expect(report.oneSidedMissingCount).toBe(0);
    expect(report.pairs[0].caseId).toBe("c2");
    expect(report.pairs[0].runB.id).toBe("2b_new");
  });
});
