import { useMemo, useState } from "react";
import { AlertTriangle, Columns2, Pin, X } from "lucide-react";
import type {
  AbComparisonReport,
  EvalSuiteState,
  EvalVariantSlot,
  HarnessSnapshot,
} from "../../core/types.js";
import type { EphemeralStepEvidence } from "../transcriptParser.js";

interface AbComparisonPaneProps {
  snapshot: HarnessSnapshot;
  suite: EvalSuiteState;
  comparison: AbComparisonReport;
  ephemeralBySha: Record<string, EphemeralStepEvidence[]>;
  onPinVariant: (slot: EvalVariantSlot) => Promise<void>;
}

function formatSigned(val: number | null): string {
  if (val === null) return "—";
  return val > 0 ? `+${val.toLocaleString()}` : val.toLocaleString();
}

function formatDuration(ms: number | null): string {
  if (ms === null) return "—";
  const sec = Math.round(ms / 1000);
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m > 0 ? `${m}m ${String(s).padStart(2, "0")}s` : `${s}s`;
}

export function AbComparisonPane({
  snapshot,
  suite,
  comparison,
  ephemeralBySha,
  onPinVariant,
}: AbComparisonPaneProps) {
  const [selectedCaseId, setSelectedCaseId] = useState<string | null>(
    comparison.pairs[0]?.caseId ?? null,
  );
  const [wideOpen, setWideOpen] = useState(false);

  const selectedPair = useMemo(
    () => comparison.pairs.find((p) => p.caseId === selectedCaseId) ?? comparison.pairs[0] ?? null,
    [comparison.pairs, selectedCaseId],
  );

  const varA = suite.pinnedVariants.A;
  const varB = suite.pinnedVariants.B;
  const budgetDelta = varA && varB ? varB.budgetUsedTokens - varA.budgetUsedTokens : null;

  return (
    <div className="workbench-grid">
      <aside className="left-pane">
        <div className="source-group">
          <h2 className="pane-heading" style={{ marginBottom: 4 }}>
            Pinned Manifests
          </h2>
          <div className="panel-card variant-card">
            <div className="variant-head">
              <strong>Variant A (Baseline)</strong>
              <button type="button" className="preset-chip" onClick={() => void onPinVariant("A")}>
                <Pin size={10} /> 現在を固定
              </button>
            </div>
            {varA ? (
              <div className="sim-micro-note mono tabular">
                {varA.manifestHash.slice(0, 8)}… · CWD: {varA.targetCwd} · Global:{" "}
                {varA.includeGlobal ? "ON" : "OFF"} · {varA.budgetUsedTokens.toLocaleString()} est.
                tok
              </div>
            ) : (
              <div className="sim-micro-note">
                未固定（現在: {snapshot.manifest.manifestHash.slice(0, 8)}…）
              </div>
            )}
          </div>

          <div className="panel-card variant-card">
            <div className="variant-head">
              <strong>Variant B (Candidate)</strong>
              <button type="button" className="preset-chip" onClick={() => void onPinVariant("B")}>
                <Pin size={10} /> 現在を固定
              </button>
            </div>
            {varB ? (
              <div className="sim-micro-note mono tabular">
                {varB.manifestHash.slice(0, 8)}… · CWD: {varB.targetCwd} · Global:{" "}
                {varB.includeGlobal ? "ON" : "OFF"} · {varB.budgetUsedTokens.toLocaleString()} est.
                tok{budgetDelta !== null ? ` (${formatSigned(budgetDelta)})` : ""}
              </div>
            ) : (
              <div className="sim-micro-note">未固定</div>
            )}
          </div>
        </div>

        <div className="panel-card">
          <div className="sim-section-label" style={{ marginBottom: 6 }}>
            Eligibility Funnel
          </div>
          <div className="funnel-list tabular">
            <div>
              <span>全ケース</span>
              <strong>{comparison.totalUniqueCases}</strong>
            </div>
            <div className="funnel-highlight">
              <span>ペア成立</span>
              <strong>{comparison.pairedCount}</strong>
            </div>
            <div>
              <span>旧マニフェスト除外</span>
              <span
                style={{
                  color: comparison.staleManifestCount > 0 ? "var(--warning)" : undefined,
                  fontWeight: comparison.staleManifestCount > 0 ? 600 : undefined,
                }}
              >
                {comparison.staleManifestCount}
              </span>
            </div>
            <div>
              <span>片側欠損</span>
              <span>{comparison.oneSidedMissingCount}</span>
            </div>
            <div>
              <span>未判定 / 判定不能</span>
              <span>{comparison.unjudgedOrInconclusiveCount}</span>
            </div>
          </div>
        </div>

        <div className="panel-card confounder-box">
          <div className="sim-section-label" style={{ marginBottom: 6 }}>
            Confounder Radar
          </div>
          <div className="funnel-list tabular">
            <div>
              <span>モデル不一致</span>
              <span
                style={{
                  color:
                    comparison.confounderCounts.modelMismatch > 0 ? "var(--warning)" : undefined,
                  fontWeight: 600,
                }}
              >
                {comparison.confounderCounts.modelMismatch}
              </span>
            </div>
            <div>
              <span>部分ログ (truncated)</span>
              <span>{comparison.confounderCounts.truncatedLogs}</span>
            </div>
            <div>
              <span>Rubric 版不一致</span>
              <span>{comparison.confounderCounts.rubricMismatch}</span>
            </div>
            <div>
              <span>スコープ不一致</span>
              <span>{comparison.confounderCounts.scopeMismatch ? "あり" : "なし"}</span>
            </div>
          </div>
        </div>
      </aside>

      <main className="center-pane">
        <section className="panel-card">
          <div className="budget-header" style={{ marginBottom: 10 }}>
            <div className="budget-title-group">
              <h2 className="budget-title">2×2 Paired Outcome Matrix</h2>
              <span className="pill pill-muted tabular">n = {comparison.pairedCount}</span>
            </div>
            {comparison.isSmallSample && (
              <span className="pill pill-partial">小標本 — 勝者断定不可</span>
            )}
          </div>
          <div className="ab-matrix tabular">
            <div className="ab-cell improved">
              <span className="ab-cell-label">改善 (Fail → Pass)</span>
              <strong className="ab-cell-num">
                {comparison.matrix.improved} / {comparison.pairedCount}
              </strong>
            </div>
            <div className={`ab-cell ${comparison.matrix.regressed > 0 ? "regressed" : ""}`}>
              <span className="ab-cell-label">退行 (Pass → Fail)</span>
              <strong className="ab-cell-num">
                {comparison.matrix.regressed} / {comparison.pairedCount}
              </strong>
            </div>
            <div className="ab-cell">
              <span className="ab-cell-label">両方成功 (Pass → Pass)</span>
              <strong className="ab-cell-num">
                {comparison.matrix.bothPass} / {comparison.pairedCount}
              </strong>
            </div>
            <div className="ab-cell">
              <span className="ab-cell-label">両方失敗 (Fail → Fail)</span>
              <strong className="ab-cell-num">
                {comparison.matrix.bothFail} / {comparison.pairedCount}
              </strong>
            </div>
          </div>
        </section>

        <section className="panel-card">
          <div className="budget-header" style={{ marginBottom: 8 }}>
            <div className="budget-title-group">
              <h2 className="budget-title">Observed Telemetry Deltas (B − A)</h2>
              <span className="pill pill-verified">実測</span>
            </div>
          </div>
          <div className="delta-strip tabular">
            <div>
              <span className="sim-micro-note">
                Input Δ (n={comparison.metricDeltas.inputTokens.coverage})
              </span>
              <strong>{formatSigned(comparison.metricDeltas.inputTokens.avgDelta)}</strong>
            </div>
            <div>
              <span className="sim-micro-note">
                Cache Read Δ (n={comparison.metricDeltas.cacheReadTokens.coverage})
              </span>
              <strong>{formatSigned(comparison.metricDeltas.cacheReadTokens.avgDelta)}</strong>
            </div>
            <div>
              <span className="sim-micro-note">
                Output Δ (n={comparison.metricDeltas.outputTokens.coverage})
              </span>
              <strong>{formatSigned(comparison.metricDeltas.outputTokens.avgDelta)}</strong>
            </div>
            <div>
              <span className="sim-micro-note">
                Tools Δ (n={comparison.metricDeltas.toolCalls.coverage})
              </span>
              <strong>{formatSigned(comparison.metricDeltas.toolCalls.avgDelta)}</strong>
            </div>
            <div>
              <span className="sim-micro-note">
                exit≠0 Δ (n={comparison.metricDeltas.nonZeroExits.coverage})
              </span>
              <strong>{formatSigned(comparison.metricDeltas.nonZeroExits.avgDelta)}</strong>
            </div>
          </div>
        </section>

        <section className="diag-table">
          <div className="hook-group-header">
            <span>Paired Cases ({comparison.pairs.length})</span>
            <span className="micro-tag">退行優先順</span>
          </div>
          {comparison.pairs.length === 0 ? (
            <div className="empty-state">
              判定済みペアがありません。Open Coding で A / B 双方に Pass / Fail を付与してください。
            </div>
          ) : (
            comparison.pairs.map((p) => (
              <button
                key={p.caseId}
                type="button"
                className={`hook-row ${selectedPair?.caseId === p.caseId ? "selected" : ""}`}
                onClick={() => setSelectedCaseId(p.caseId)}
              >
                <span className="dot-slot">
                  {p.category === "regressed" && <span className="sev-dot critical" />}
                  {p.category === "improved" && <span className="sev-dot trim" />}
                </span>
                <span className="mono hook-row-name">{p.caseId}</span>
                <span className="hook-row-matcher">
                  {p.category === "regressed"
                    ? "Pass → Fail (退行)"
                    : p.category === "improved"
                      ? "Fail → Pass (改善)"
                      : p.category === "both_pass"
                        ? "Pass → Pass"
                        : "Fail → Fail"}
                </span>
                <span className="hook-row-right tabular">
                  {p.confounders.length > 0 && (
                    <span className="pill pill-partial" title={p.confounders.join(", ")}>
                      <AlertTriangle size={10} /> {p.confounders[0]}
                    </span>
                  )}
                  <span className="micro-tag">
                    tools {p.runA.telemetry.toolCallCount}→{p.runB.telemetry.toolCallCount}
                  </span>
                </span>
              </button>
            ))
          )}
        </section>
      </main>

      <aside className="right-pane">
        <section className="inspector-section">
          <div className="budget-header" style={{ marginBottom: 6 }}>
            <h3 className="budget-title" style={{ fontSize: 13 }}>
              Harness Manifest Diff
            </h3>
            {comparison.manifestDiff && (
              <span className="mono micro-tag">
                {comparison.manifestDiff.fromHash.slice(0, 6)} →{" "}
                {comparison.manifestDiff.toHash.slice(0, 6)}
              </span>
            )}
          </div>
          {!comparison.manifestDiff ? (
            <div className="sim-micro-note">
              Variant A と B の両方を固定すると構造差分を表示します。
            </div>
          ) : comparison.manifestDiff.entries.length === 0 ? (
            <div className="sim-micro-note">差分なし（同一マニフェスト）</div>
          ) : (
            <div className="diag-table">
              {comparison.manifestDiff.entries.map((entry, idx) => (
                <div key={`${entry.displayPath}:${idx}`} className="manifest-diff-row">
                  <span className={`mono diff-glyph ${entry.kind}`} aria-label={entry.kind}>
                    {entry.kind === "added" ? "+" : entry.kind === "removed" ? "-" : "~"}
                  </span>
                  <div style={{ minWidth: 0 }}>
                    <div className="mono" style={{ fontSize: 12, fontWeight: 600 }}>
                      {entry.displayPath}
                    </div>
                    <div className="sim-micro-note">{entry.detail}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {selectedPair && (
          <section
            className="inspector-section"
            style={{ borderTop: "1px solid var(--outline-variant)", paddingTop: 12 }}
          >
            <div className="budget-header" style={{ marginBottom: 6 }}>
              <h3 className="inspector-path">
                {selectedPair.caseId} ·{" "}
                {selectedPair.category === "regressed"
                  ? "Pass → Fail"
                  : selectedPair.category === "improved"
                    ? "Fail → Pass"
                    : selectedPair.category === "both_pass"
                      ? "Pass → Pass"
                      : "Fail → Fail"}
              </h3>
              <span className="pill pill-muted">手動紐付け</span>
            </div>

            <table className="ab-detail-table tabular">
              <thead>
                <tr>
                  <th>Metric</th>
                  <th>Variant A</th>
                  <th>Variant B</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>Outcome</td>
                  <td>{selectedPair.runA.outcome}</td>
                  <td>{selectedPair.runB.outcome}</td>
                </tr>
                <tr>
                  <td>Model</td>
                  <td className="mono">{selectedPair.runA.telemetry.models[0] ?? "—"}</td>
                  <td className="mono">{selectedPair.runB.telemetry.models[0] ?? "—"}</td>
                </tr>
                <tr>
                  <td>in / cache / out</td>
                  <td className="mono">
                    {selectedPair.runA.telemetry.inputTokens?.toLocaleString() ?? "—"} /{" "}
                    {selectedPair.runA.telemetry.cacheReadTokens?.toLocaleString() ?? "—"} /{" "}
                    {selectedPair.runA.telemetry.outputTokens?.toLocaleString() ?? "—"}
                  </td>
                  <td className="mono">
                    {selectedPair.runB.telemetry.inputTokens?.toLocaleString() ?? "—"} /{" "}
                    {selectedPair.runB.telemetry.cacheReadTokens?.toLocaleString() ?? "—"} /{" "}
                    {selectedPair.runB.telemetry.outputTokens?.toLocaleString() ?? "—"}
                  </td>
                </tr>
                <tr>
                  <td>tools</td>
                  <td>{selectedPair.runA.telemetry.toolCallCount}</td>
                  <td>{selectedPair.runB.telemetry.toolCallCount}</td>
                </tr>
                <tr>
                  <td>exit≠0</td>
                  <td>{selectedPair.runA.telemetry.nonZeroExitCount}</td>
                  <td
                    style={{
                      color:
                        selectedPair.runB.telemetry.nonZeroExitCount > 0
                          ? "var(--critical)"
                          : undefined,
                    }}
                  >
                    {selectedPair.runB.telemetry.nonZeroExitCount}
                  </td>
                </tr>
                <tr>
                  <td>観測経過</td>
                  <td>{formatDuration(selectedPair.runA.telemetry.observedElapsedMs)}</td>
                  <td>{formatDuration(selectedPair.runB.telemetry.observedElapsedMs)}</td>
                </tr>
              </tbody>
            </table>

            {selectedPair.runB.failureTags.length > 0 && (
              <div className="preset-row">
                {selectedPair.runB.failureTags.map((t) => (
                  <span key={t} className="tag-chip mono">
                    {t}
                  </span>
                ))}
              </div>
            )}

            <button type="button" className="btn-secondary" onClick={() => setWideOpen(true)}>
              <Columns2 size={12} /> 横並びトレース比較を開く
            </button>
            <div className="sim-micro-note">原本未読込時は再インポートで本文を展開</div>
          </section>
        )}
      </aside>

      {wideOpen && selectedPair && (
        <div className="wide-modal-backdrop" role="dialog" aria-modal="true">
          <div className="wide-modal">
            <div className="budget-header" style={{ marginBottom: 12 }}>
              <h2 className="budget-title">Side-by-Side Trace Evidence — {selectedPair.caseId}</h2>
              <button type="button" className="preset-chip" onClick={() => setWideOpen(false)}>
                <X size={12} /> 閉じる
              </button>
            </div>
            <div className="wide-compare-grid">
              {[
                { label: "Variant A", run: selectedPair.runA },
                { label: "Variant B", run: selectedPair.runB },
              ].map(({ label, run }) => {
                const eph = ephemeralBySha[run.telemetry.transcriptSha256];
                return (
                  <div key={label} className="diag-table" style={{ overflowY: "auto" }}>
                    <div className="hook-group-header">
                      <span>
                        {label} ({run.outcome})
                      </span>
                      <span className="mono micro-tag">
                        {run.telemetry.transcriptSha256.slice(0, 8)}…
                      </span>
                    </div>
                    {!eph ? (
                      <div className="empty-state">
                        原本未読込（同じ SHA-256 の transcript.jsonl を再インポートしてください）
                      </div>
                    ) : (
                      eph.map((s) => (
                        <div key={s.lineNumber} className="step-row">
                          <div className="step-row-top">
                            <span className="mono micro-tag">
                              #L{s.lineNumber} · {s.type}
                            </span>
                            {s.exitCode !== null && s.exitCode !== 0 && (
                              <span className="pill pill-critical">exit {s.exitCode}</span>
                            )}
                          </div>
                          {s.excerpt && <div className="step-excerpt mono">{s.excerpt}</div>}
                        </div>
                      ))
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
