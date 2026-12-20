import type {
  AbComparisonReport,
  EvalRunRecord,
  EvalSuiteState,
  HarnessManifest,
  HarnessManifestItem,
  ManifestDiffEntry,
  ManifestDiffSummary,
  MetricDeltaSummary,
  PairedCaseCategory,
  PairedCaseComparison,
} from "./types.js";

const SMALL_SAMPLE_THRESHOLD = 10;

function manifestItemKey(item: HarnessManifestItem): string {
  return `${item.category}\0${item.displayPath}\0${item.scope}`;
}

export function diffHarnessManifests(a: HarnessManifest, b: HarnessManifest): ManifestDiffSummary {
  const mapA = new Map(a.items.map((it) => [manifestItemKey(it), it]));
  const mapB = new Map(b.items.map((it) => [manifestItemKey(it), it]));
  const keys = Array.from(new Set([...mapA.keys(), ...mapB.keys()])).sort();
  const entries: ManifestDiffEntry[] = [];

  for (const key of keys) {
    const before = mapA.get(key);
    const after = mapB.get(key);
    if (!before && after) {
      entries.push({
        kind: "added",
        displayPath: after.displayPath,
        category: after.category,
        after,
        detail: `追加 (${after.disclosure}${after.estimatedTokens !== null ? ` · ${after.estimatedTokens.toLocaleString()} est. tok` : ""})`,
      });
    } else if (before && !after) {
      entries.push({
        kind: "removed",
        displayPath: before.displayPath,
        category: before.category,
        before,
        detail: `削除${before.estimatedTokens !== null ? ` (-${before.estimatedTokens.toLocaleString()} est. tok)` : ""}`,
      });
    } else if (before && after) {
      const contentChanged =
        before.contentDigest !== after.contentDigest ||
        before.expandedBytes !== after.expandedBytes ||
        before.truncated !== after.truncated;
      const dispChanged =
        before.status !== after.status || before.budgetDisposition !== after.budgetDisposition;
      if (contentChanged) {
        const sizeNote =
          before.expandedBytes !== null && after.expandedBytes !== null
            ? `${(before.expandedBytes / 1000).toFixed(1)} KB → ${(after.expandedBytes / 1000).toFixed(1)} KB`
            : "内容変更";
        const truncNote =
          before.truncated && !after.truncated
            ? " (切詰解消)"
            : !before.truncated && after.truncated
              ? " (切詰発生)"
              : "";
        entries.push({
          kind: "modified",
          displayPath: after.displayPath,
          category: after.category,
          before,
          after,
          detail: `内容変更 · ${sizeNote}${truncNote}`,
        });
      } else if (dispChanged) {
        entries.push({
          kind: "disposition_changed",
          displayPath: after.displayPath,
          category: after.category,
          before,
          after,
          detail: `扱い変更: ${before.status}/${before.budgetDisposition} → ${after.status}/${after.budgetDisposition}`,
        });
      }
    }
  }

  return {
    fromHash: a.manifestHash,
    toHash: b.manifestHash,
    budgetDeltaTokens: b.budgetUsedTokens - a.budgetUsedTokens,
    scopeMismatch: a.targetCwd !== b.targetCwd || a.includeGlobal !== b.includeGlobal,
    entries,
  };
}

function sameModels(a: readonly string[], b: readonly string[]): boolean {
  const normA = Array.from(new Set(a)).sort();
  const normB = Array.from(new Set(b)).sort();
  if (normA.length === 0 && normB.length === 0) return true;
  if (normA.length !== normB.length) return false;
  return normA.every((val, i) => val === normB[i]);
}

function pickLatestRun(runs: EvalRunRecord[]): EvalRunRecord | null {
  if (runs.length === 0) return null;
  return runs.reduce((latest, cur) => (cur.updatedAt >= latest.updatedAt ? cur : latest));
}

function averageDelta(values: Array<number | null>): MetricDeltaSummary {
  const valid = values.filter((v): v is number => v !== null);
  if (valid.length === 0) {
    return { avgDelta: null, coverage: 0 };
  }
  const sum = valid.reduce((acc, v) => acc + v, 0);
  return {
    avgDelta: Math.round((sum / valid.length) * 10) / 10,
    coverage: valid.length,
  };
}

const CATEGORY_ORDER: Record<PairedCaseCategory, number> = {
  regressed: 0,
  improved: 1,
  both_fail: 2,
  both_pass: 3,
};

export function computeAbComparison(suite: EvalSuiteState): AbComparisonReport {
  const byCase = new Map<string, EvalRunRecord[]>();
  for (const run of suite.runs) {
    const list = byCase.get(run.caseId) ?? [];
    list.push(run);
    byCase.set(run.caseId, list);
  }

  let staleManifestCount = 0;
  let oneSidedMissingCount = 0;
  let unjudgedOrInconclusiveCount = 0;
  let modelMismatchCount = 0;
  let truncatedLogsCount = 0;
  let rubricMismatchCount = 0;

  const pinnedHashA = suite.pinnedVariants.A?.manifestHash ?? null;
  const pinnedHashB = suite.pinnedVariants.B?.manifestHash ?? null;

  const matrix = {
    improved: 0,
    regressed: 0,
    bothPass: 0,
    bothFail: 0,
  };

  const pairs: PairedCaseComparison[] = [];

  for (const [caseId, caseRuns] of byCase.entries()) {
    const variantARuns = caseRuns.filter((r) => r.variant === "A");
    const variantBRuns = caseRuns.filter((r) => r.variant === "B");

    const matchingARuns =
      pinnedHashA !== null
        ? variantARuns.filter((r) => r.manifestHash === pinnedHashA)
        : variantARuns;
    const matchingBRuns =
      pinnedHashB !== null
        ? variantBRuns.filter((r) => r.manifestHash === pinnedHashB)
        : variantBRuns;

    const runA = pickLatestRun(matchingARuns);
    const runB = pickLatestRun(matchingBRuns);

    const hasStaleA = pinnedHashA !== null && variantARuns.length > 0 && !runA;
    const hasStaleB = pinnedHashB !== null && variantBRuns.length > 0 && !runB;

    if (hasStaleA || hasStaleB) {
      staleManifestCount += 1;
      continue;
    }

    if (!runA || !runB) {
      oneSidedMissingCount += 1;
      continue;
    }

    const aJudged = runA.outcome === "pass" || runA.outcome === "fail";
    const bJudged = runB.outcome === "pass" || runB.outcome === "fail";
    if (!aJudged || !bJudged) {
      unjudgedOrInconclusiveCount += 1;
      continue;
    }

    let category: PairedCaseCategory;
    if (runA.outcome === "fail" && runB.outcome === "pass") {
      category = "improved";
      matrix.improved += 1;
    } else if (runA.outcome === "pass" && runB.outcome === "fail") {
      category = "regressed";
      matrix.regressed += 1;
    } else if (runA.outcome === "pass" && runB.outcome === "pass") {
      category = "both_pass";
      matrix.bothPass += 1;
    } else {
      category = "both_fail";
      matrix.bothFail += 1;
    }

    const confounders: string[] = [];
    if (!sameModels(runA.telemetry.models, runB.telemetry.models)) {
      confounders.push("モデル不一致");
      modelMismatchCount += 1;
    }
    if (runA.telemetry.truncatedStepCount > 0 || runB.telemetry.truncatedStepCount > 0) {
      confounders.push("部分ログ (truncated)");
      truncatedLogsCount += 1;
    }
    if (runA.rubricVersion !== runB.rubricVersion) {
      confounders.push("Rubric 版不一致");
      rubricMismatchCount += 1;
    }

    const inputDelta =
      runA.telemetry.inputTokens !== null && runB.telemetry.inputTokens !== null
        ? runB.telemetry.inputTokens - runA.telemetry.inputTokens
        : null;
    const cacheReadDelta =
      runA.telemetry.cacheReadTokens !== null && runB.telemetry.cacheReadTokens !== null
        ? runB.telemetry.cacheReadTokens - runA.telemetry.cacheReadTokens
        : null;
    const outputDelta =
      runA.telemetry.outputTokens !== null && runB.telemetry.outputTokens !== null
        ? runB.telemetry.outputTokens - runA.telemetry.outputTokens
        : null;
    const elapsedDeltaMs =
      runA.telemetry.observedElapsedMs !== null && runB.telemetry.observedElapsedMs !== null
        ? runB.telemetry.observedElapsedMs - runA.telemetry.observedElapsedMs
        : null;

    pairs.push({
      caseId,
      runA,
      runB,
      category,
      confounders,
      inputDelta,
      cacheReadDelta,
      outputDelta,
      toolCallDelta: runB.telemetry.toolCallCount - runA.telemetry.toolCallCount,
      nonZeroExitDelta: runB.telemetry.nonZeroExitCount - runA.telemetry.nonZeroExitCount,
      elapsedDeltaMs,
    });
  }

  pairs.sort((a, b) => {
    const rankDiff = CATEGORY_ORDER[a.category] - CATEGORY_ORDER[b.category];
    if (rankDiff !== 0) return rankDiff;
    return a.caseId.localeCompare(b.caseId);
  });

  const manifestDiff =
    suite.pinnedVariants.A && suite.pinnedVariants.B
      ? diffHarnessManifests(suite.pinnedVariants.A, suite.pinnedVariants.B)
      : null;

  return {
    smallSampleThreshold: SMALL_SAMPLE_THRESHOLD,
    isSmallSample: pairs.length < SMALL_SAMPLE_THRESHOLD,
    totalUniqueCases: byCase.size,
    pairedCount: pairs.length,
    staleManifestCount,
    oneSidedMissingCount,
    unjudgedOrInconclusiveCount,
    matrix,
    metricDeltas: {
      inputTokens: averageDelta(pairs.map((p) => p.inputDelta)),
      cacheReadTokens: averageDelta(pairs.map((p) => p.cacheReadDelta)),
      outputTokens: averageDelta(pairs.map((p) => p.outputDelta)),
      toolCalls: averageDelta(pairs.map((p) => p.toolCallDelta)),
      nonZeroExits: averageDelta(pairs.map((p) => p.nonZeroExitDelta)),
    },
    confounderCounts: {
      modelMismatch: modelMismatchCount,
      truncatedLogs: truncatedLogsCount,
      rubricMismatch: rubricMismatchCount,
      scopeMismatch: manifestDiff?.scopeMismatch ?? false,
    },
    pairs,
    manifestDiff,
  };
}

export interface ParetoEntry {
  tag: string;
  failedCaseCount: number;
  totalFailedCases: number;
}

export function computeFailureModePareto(runs: readonly EvalRunRecord[]): ParetoEntry[] {
  const failedRuns = runs.filter((r) => r.outcome === "fail");
  const distinctFailedCases = new Set(failedRuns.map((r) => r.caseId));
  const casesByTag = new Map<string, Set<string>>();

  for (const run of failedRuns) {
    for (const tag of run.failureTags) {
      const cleaned = tag.trim();
      if (!cleaned) continue;
      const set = casesByTag.get(cleaned) ?? new Set<string>();
      set.add(run.caseId);
      casesByTag.set(cleaned, set);
    }
  }

  return Array.from(casesByTag.entries())
    .map(([tag, set]) => ({
      tag,
      failedCaseCount: set.size,
      totalFailedCases: distinctFailedCases.size,
    }))
    .sort((a, b) => b.failedCaseCount - a.failedCaseCount || a.tag.localeCompare(b.tag));
}

export function buildEvalExportJson(
  suite: EvalSuiteState,
  options: { includeSensitiveNotes: boolean },
): string {
  const comparison = computeAbComparison(suite);
  const latestRubric =
    suite.rubricVersions.length > 0 ? suite.rubricVersions[suite.rubricVersions.length - 1] : null;

  const payload = {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    sensitiveNotesIncluded: options.includeSensitiveNotes,
    pinnedVariants: {
      A: suite.pinnedVariants.A
        ? {
            manifestHash: suite.pinnedVariants.A.manifestHash,
            targetCwd: suite.pinnedVariants.A.targetCwd,
            includeGlobal: suite.pinnedVariants.A.includeGlobal,
            budgetUsedTokens: suite.pinnedVariants.A.budgetUsedTokens,
          }
        : null,
      B: suite.pinnedVariants.B
        ? {
            manifestHash: suite.pinnedVariants.B.manifestHash,
            targetCwd: suite.pinnedVariants.B.targetCwd,
            includeGlobal: suite.pinnedVariants.B.includeGlobal,
            budgetUsedTokens: suite.pinnedVariants.B.budgetUsedTokens,
          }
        : null,
    },
    rubric: latestRubric,
    comparisonSummary: {
      isSmallSample: comparison.isSmallSample,
      totalUniqueCases: comparison.totalUniqueCases,
      pairedCount: comparison.pairedCount,
      staleManifestCount: comparison.staleManifestCount,
      oneSidedMissingCount: comparison.oneSidedMissingCount,
      unjudgedOrInconclusiveCount: comparison.unjudgedOrInconclusiveCount,
      matrix: comparison.matrix,
      metricDeltas: comparison.metricDeltas,
      confounderCounts: comparison.confounderCounts,
      manifestDiffEntries: comparison.manifestDiff?.entries.map((e) => ({
        kind: e.kind,
        displayPath: e.displayPath,
        detail: e.detail,
      })),
    },
    runs: suite.runs.map((r) => ({
      caseId: r.caseId,
      variant: r.variant,
      bindingState: r.bindingState,
      outcome: r.outcome,
      rubricVersion: r.rubricVersion,
      rubricChecks: r.rubricChecks,
      telemetry: {
        transcriptSha256: r.telemetry.transcriptSha256,
        models: r.telemetry.models,
        inputTokens: r.telemetry.inputTokens,
        cacheReadTokens: r.telemetry.cacheReadTokens,
        outputTokens: r.telemetry.outputTokens,
        toolCallCount: r.telemetry.toolCallCount,
        nonZeroExitCount: r.telemetry.nonZeroExitCount,
        observedElapsedMs: r.telemetry.observedElapsedMs,
        truncatedStepCount: r.telemetry.truncatedStepCount,
      },
      ...(options.includeSensitiveNotes
        ? {
            failureTags: r.failureTags,
            rootCauseNote: r.rootCauseNote,
            evidenceAnchors: r.evidenceAnchors,
          }
        : {}),
    })),
  };

  return JSON.stringify(payload, null, 2);
}

export function buildEvalExportMarkdown(
  suite: EvalSuiteState,
  options: { includeSensitiveNotes: boolean },
): string {
  const comparison = computeAbComparison(suite);
  const latestRubric =
    suite.rubricVersions.length > 0 ? suite.rubricVersions[suite.rubricVersions.length - 1] : null;

  const lines: string[] = [
    "# Harness Studio Eval Report",
    "",
    `- **Paired cases (n)**: ${comparison.pairedCount} / ${comparison.totalUniqueCases}${comparison.isSmallSample ? " (小標本 — 勝者断定不可)" : ""}`,
    `- **Sensitive notes / tags**: ${options.includeSensitiveNotes ? "含む（取扱い注意）" : "除外（既定）"}`,
    `- **Variant A**: \`${suite.pinnedVariants.A?.manifestHash ?? "未固定"}\``,
    `- **Variant B**: \`${suite.pinnedVariants.B?.manifestHash ?? "未固定"}\``,
    "",
    "## 2×2 Paired Outcome Matrix",
    "",
    "| Outcome | Count |",
    "| :--- | ---: |",
    `| 改善 (Fail → Pass) | ${comparison.matrix.improved} |`,
    `| 退行 (Pass → Fail) | ${comparison.matrix.regressed} |`,
    `| 両方成功 (Pass → Pass) | ${comparison.matrix.bothPass} |`,
    `| 両方失敗 (Fail → Fail) | ${comparison.matrix.bothFail} |`,
    "",
    "## Eligibility Funnel & Confounders",
    "",
    `- 旧マニフェスト除外: ${comparison.staleManifestCount} 件`,
    `- 片側欠損: ${comparison.oneSidedMissingCount} 件`,
    `- 未判定 / 判定不能: ${comparison.unjudgedOrInconclusiveCount} 件`,
    `- モデル不一致: ${comparison.confounderCounts.modelMismatch} 件`,
    `- 部分ログ (truncated): ${comparison.confounderCounts.truncatedLogs} 件`,
    `- Rubric 版不一致: ${comparison.confounderCounts.rubricMismatch} 件`,
    `- スコープ不一致: ${comparison.confounderCounts.scopeMismatch ? "あり" : "なし"}`,
  ];

  if (latestRubric && latestRubric.criteria.length > 0) {
    lines.push("", `## Binary Rubric (v${latestRubric.version})`, "");
    for (const c of latestRubric.criteria.filter((x) => x.active)) {
      lines.push(`- [ ] ${c.title}`);
    }
  }

  if (options.includeSensitiveNotes) {
    const failed = suite.runs.filter((r) => r.outcome === "fail");
    if (failed.length > 0) {
      lines.push("", "## Failure Notes (Sensitive)", "");
      for (const r of failed) {
        lines.push(
          `- **${r.caseId}** (${r.variant ?? "unbound"}): tags=[${r.failureTags.join(", ")}]${r.rootCauseNote ? ` — ${r.rootCauseNote.replace(/\n/g, " ")}` : ""}`,
        );
      }
    }
  }

  return `${lines.join("\n")}\n`;
}
