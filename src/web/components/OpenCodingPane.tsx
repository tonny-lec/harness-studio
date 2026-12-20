import { type ChangeEvent, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Download,
  Pin,
  Plus,
  RotateCcw,
  Trash2,
  Undo2,
  Upload,
  X,
} from "lucide-react";
import {
  buildEvalExportJson,
  buildEvalExportMarkdown,
  computeFailureModePareto,
} from "../../core/evalComparison.js";
import type {
  EvalBindingState,
  EvalEvidenceAnchor,
  EvalOutcome,
  EvalRunRecord,
  EvalSuiteState,
  EvalVariantSlot,
  HarnessSnapshot,
  RubricCriterion,
  TranscriptRunTelemetry,
} from "../../core/types.js";
import { type EphemeralStepEvidence, parseTranscriptStream } from "../transcriptParser.js";

interface OpenCodingPaneProps {
  snapshot: HarnessSnapshot;
  suite: EvalSuiteState;
  ephemeralBySha: Record<string, EphemeralStepEvidence[]>;
  onImportRun: (params: {
    caseId: string;
    variant: EvalVariantSlot | null;
    bindingState: EvalBindingState;
    manifestHash: string | null;
    telemetry: TranscriptRunTelemetry;
    ephemeralSteps: EphemeralStepEvidence[];
  }) => Promise<string | null>;
  onUpdateRun: (
    runId: string,
    patch: {
      outcome?: EvalOutcome;
      evidenceAnchors?: EvalEvidenceAnchor[];
      failureTags?: string[];
      rootCauseNote?: string;
      rubricVersion?: number | null;
      rubricChecks?: Record<string, boolean | null>;
    },
  ) => Promise<void>;
  onDeleteRun: (runId: string) => Promise<void>;
  onCreateRubricVersion: (criteria: RubricCriterion[]) => Promise<void>;
}

function formatDuration(ms: number | null): string {
  if (ms === null) return "—";
  const totalSec = Math.round(ms / 1000);
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return min > 0 ? `${min}m ${String(sec).padStart(2, "0")}s` : `${sec}s`;
}

function outcomeShortLabel(outcome: EvalOutcome): string {
  switch (outcome) {
    case "pass":
      return "Pass";
    case "fail":
      return "Fail";
    case "inconclusive":
      return "判定不能";
    case "unjudged":
      return "未判定";
  }
}

function downloadText(filename: string, text: string, mime: string): void {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function OpenCodingPane({
  snapshot,
  suite,
  ephemeralBySha,
  onImportRun,
  onUpdateRun,
  onDeleteRun,
  onCreateRubricVersion,
}: OpenCodingPaneProps) {
  const [selectedRunId, setSelectedRunId] = useState<string | null>(suite.runs[0]?.id ?? null);
  const [importCaseId, setImportCaseId] = useState("");
  const [importVariant, setImportVariant] = useState<EvalVariantSlot | "">("B");
  const [importProgress, setImportProgress] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [paretoOpen, setParetoOpen] = useState(true);
  const [newTag, setNewTag] = useState("");
  const [noteDraft, setNoteDraft] = useState("");
  const [includeSensitiveExport, setIncludeSensitiveExport] = useState(false);
  const [undoSnapshot, setUndoSnapshot] = useState<{
    runId: string;
    outcome: EvalOutcome;
  } | null>(null);

  const selectedRun = useMemo(
    () => suite.runs.find((r) => r.id === selectedRunId) ?? suite.runs[0] ?? null,
    [selectedRunId, suite.runs],
  );

  useEffect(() => {
    if (selectedRun && selectedRun.id !== selectedRunId) {
      setSelectedRunId(selectedRun.id);
    }
  }, [selectedRun, selectedRunId]);

  useEffect(() => {
    setNoteDraft(selectedRun?.rootCauseNote ?? "");
  }, [selectedRun?.id, selectedRun?.rootCauseNote]);

  const pareto = useMemo(() => computeFailureModePareto(suite.runs), [suite.runs]);
  const latestRubric =
    suite.rubricVersions.length > 0 ? suite.rubricVersions[suite.rubricVersions.length - 1] : null;

  const setOutcomeWithUndo = async (run: EvalRunRecord, nextOutcome: EvalOutcome) => {
    if (run.outcome === nextOutcome) return;
    setUndoSnapshot({ runId: run.id, outcome: run.outcome });
    await onUpdateRun(run.id, { outcome: nextOutcome });
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (suite.runs.length === 0) return;

      const curIdx = suite.runs.findIndex((r) => r.id === selectedRun?.id);
      if (e.key === "j" && curIdx >= 0 && curIdx < suite.runs.length - 1) {
        e.preventDefault();
        setSelectedRunId(suite.runs[curIdx + 1].id);
      } else if (e.key === "k" && curIdx > 0) {
        e.preventDefault();
        setSelectedRunId(suite.runs[curIdx - 1].id);
      } else if (selectedRun && e.key === "1") {
        e.preventDefault();
        void setOutcomeWithUndo(selectedRun, "pass");
      } else if (selectedRun && e.key === "2") {
        e.preventDefault();
        void setOutcomeWithUndo(selectedRun, "fail");
      } else if (selectedRun && e.key === "3") {
        e.preventDefault();
        void setOutcomeWithUndo(selectedRun, "inconclusive");
      } else if (selectedRun && e.key === "0") {
        e.preventDefault();
        void setOutcomeWithUndo(selectedRun, "unjudged");
      } else if (e.key === "z" && undoSnapshot) {
        e.preventDefault();
        void onUpdateRun(undoSnapshot.runId, { outcome: undoSnapshot.outcome });
        setUndoSnapshot(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  const handleFileSelected = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    const derivedCaseId =
      importCaseId.trim() || file.name.replace(/\.jsonl$/i, "").slice(0, 60) || "case-01";
    const controller = new AbortController();
    abortRef.current = controller;
    setImportError(null);
    setImportProgress("0%");

    try {
      const parsed = await parseTranscriptStream({
        stream: file.stream(),
        fileName: file.name,
        byteSize: file.size,
        signal: controller.signal,
        onProgress: (read, total) => {
          if (total > 0) {
            setImportProgress(`${Math.round((read / total) * 100)}%`);
          }
        },
      });
      const variant = importVariant === "" ? null : importVariant;
      const pinnedHash = variant ? (suite.pinnedVariants[variant]?.manifestHash ?? null) : null;
      const newId = await onImportRun({
        caseId: derivedCaseId,
        variant,
        bindingState: variant ? "manually_attested" : "unbound",
        manifestHash: pinnedHash ?? snapshot.manifest.manifestHash,
        telemetry: parsed.telemetry,
        ephemeralSteps: parsed.ephemeralSteps,
      });
      if (newId) {
        setSelectedRunId(newId);
        setImportCaseId("");
      }
    } catch (err) {
      setImportError(err instanceof Error ? err.message : "インポートに失敗しました。");
    } finally {
      setImportProgress(null);
      abortRef.current = null;
    }
  };

  const ephemeralSteps = selectedRun
    ? (ephemeralBySha[selectedRun.telemetry.transcriptSha256] ?? null)
    : null;

  const toggleAnchor = async (lineNumber: number, stepIndex: number | null, summary: string) => {
    if (!selectedRun) return;
    const exists = selectedRun.evidenceAnchors.some((a) => a.lineNumber === lineNumber);
    const next = exists
      ? selectedRun.evidenceAnchors.filter((a) => a.lineNumber !== lineNumber)
      : [
          ...selectedRun.evidenceAnchors,
          {
            transcriptSha256: selectedRun.telemetry.transcriptSha256,
            lineNumber,
            stepIndex,
            summary: summary.slice(0, 160),
          },
        ];
    await onUpdateRun(selectedRun.id, { evidenceAnchors: next });
  };

  const handleAddTag = async () => {
    if (!selectedRun) return;
    const tag = newTag.trim();
    if (!tag || selectedRun.failureTags.includes(tag)) return;
    await onUpdateRun(selectedRun.id, { failureTags: [...selectedRun.failureTags, tag] });
    setNewTag("");
  };

  const handlePromoteTagToRubric = async (tag: string) => {
    const existing = latestRubric?.criteria ?? [];
    if (existing.some((c) => c.promotedFromTag === tag)) return;
    await onCreateRubricVersion([
      ...existing,
      {
        id: `crit_${Math.random().toString(16).slice(2, 14)}`,
        title: `${tag} を再発させない`,
        promotedFromTag: tag,
        active: true,
      },
    ]);
  };

  const maxPareto = Math.max(1, ...pareto.map((p) => p.failedCaseCount));

  return (
    <div className="workbench-grid">
      {/* Left Pane: Import + Case Queue + Failure-Mode Pareto */}
      <aside className="left-pane">
        <div className="mcp-import-box">
          <div
            className="sim-section-label"
            style={{ display: "flex", alignItems: "center", gap: 6 }}
          >
            <Upload size={12} aria-hidden="true" />
            transcript.jsonl インポート
          </div>
          <input
            type="text"
            className="sim-input mono"
            placeholder="caseId (例: case-01)"
            value={importCaseId}
            onChange={(e) => setImportCaseId(e.target.value)}
          />
          <div className="preset-row">
            <select
              className="cwd-select"
              aria-label="Variant slot"
              value={importVariant}
              onChange={(e) => setImportVariant(e.target.value as EvalVariantSlot | "")}
            >
              <option value="A">Variant A (手動)</option>
              <option value="B">Variant B (手動)</option>
              <option value="">未紐付け</option>
            </select>
            <input
              ref={fileInputRef}
              type="file"
              accept=".jsonl,.ndjson,application/x-ndjson,text/plain"
              hidden
              onChange={(e) => void handleFileSelected(e)}
            />
            <button
              type="button"
              className="btn-secondary"
              disabled={importProgress !== null}
              onClick={() => fileInputRef.current?.click()}
            >
              {importProgress ? `読込 ${importProgress}` : "ファイル選択"}
            </button>
            {importProgress && (
              <button
                type="button"
                className="preset-chip"
                onClick={() => abortRef.current?.abort()}
              >
                中止
              </button>
            )}
          </div>
          {importError && (
            <div className="sim-micro-note" style={{ color: "var(--critical)" }}>
              {importError}
            </div>
          )}
          <div className="sim-micro-note">ブラウザ内処理 · 上限 100MB · 原本は保存なし</div>
        </div>

        <div className="source-group">
          <h2 className="pane-heading" style={{ marginBottom: 4 }}>
            Case Queue ({suite.runs.length})
          </h2>
          {suite.runs.map((run) => {
            const loaded = ephemeralBySha[run.telemetry.transcriptSha256] !== undefined;
            const dotClass =
              run.outcome === "fail"
                ? "critical"
                : run.outcome === "inconclusive"
                  ? "partial"
                  : null;
            return (
              <button
                key={run.id}
                type="button"
                className={`source-row ${selectedRun?.id === run.id ? "selected" : ""}`}
                onClick={() => setSelectedRunId(run.id)}
              >
                <span className="source-row-left">
                  <span className="dot-slot">
                    {dotClass && <span className={`sev-dot ${dotClass}`} />}
                  </span>
                  <span className="source-name">{run.caseId}</span>
                  {run.variant && <span className="micro-tag">{run.variant}</span>}
                </span>
                <span className="micro-tag tabular">
                  {!loaded
                    ? "原本未読込"
                    : run.telemetry.nonZeroExitCount > 0
                      ? `exit≠0 (${run.telemetry.nonZeroExitCount})`
                      : outcomeShortLabel(run.outcome)}
                </span>
              </button>
            );
          })}
        </div>

        {pareto.length > 0 && (
          <div className="diag-table" style={{ marginTop: "auto" }}>
            <button
              type="button"
              className="accordion-toggle"
              aria-expanded={paretoOpen}
              onClick={() => setParetoOpen((o) => !o)}
            >
              {paretoOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
              <span>
                Failure-Mode Pareto · Fail {pareto[0]?.totalFailedCases ?? 0}件 · 重複タグあり
              </span>
            </button>
            {paretoOpen && (
              <div className="pareto-list">
                {pareto.map((p) => (
                  <div key={p.tag} className="pareto-row">
                    <span className="mono pareto-tag">{p.tag}</span>
                    <span className="pareto-track">
                      <span
                        className="pareto-fill"
                        style={{ width: `${(p.failedCaseCount / maxPareto) * 100}%` }}
                      />
                    </span>
                    <span className="mono tabular">{p.failedCaseCount}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </aside>

      {/* Center Pane: Telemetry Strip + Step-Anchored Trajectory */}
      <main className="center-pane">
        {!selectedRun ? (
          <div className="panel-card empty-state">
            左ペインから transcript.jsonl をインポートしてください。
          </div>
        ) : (
          <>
            <section className="panel-card eval-telemetry-strip tabular">
              <span className="pill pill-verified">実測</span>
              <span className="mono">
                {selectedRun.telemetry.models.join(", ") || "model 未記録"}
              </span>
              <span>in {selectedRun.telemetry.inputTokens?.toLocaleString() ?? "—"}</span>
              <span>cache {selectedRun.telemetry.cacheReadTokens?.toLocaleString() ?? "—"}</span>
              <span>out {selectedRun.telemetry.outputTokens?.toLocaleString() ?? "—"}</span>
              <span>tools {selectedRun.telemetry.toolCallCount}</span>
              <span
                style={{
                  color: selectedRun.telemetry.nonZeroExitCount > 0 ? "var(--critical)" : undefined,
                  fontWeight: selectedRun.telemetry.nonZeroExitCount > 0 ? 700 : undefined,
                }}
              >
                exit≠0: {selectedRun.telemetry.nonZeroExitCount}
              </span>
              <span>観測経過 {formatDuration(selectedRun.telemetry.observedElapsedMs)}</span>
              {selectedRun.telemetry.truncatedStepCount > 0 && (
                <span className="pill pill-partial">
                  部分 ({selectedRun.telemetry.truncatedStepCount} truncated)
                </span>
              )}
              {selectedRun.bindingState === "manually_attested" && (
                <span className="pill pill-muted">手動紐付け</span>
              )}
            </section>

            {!ephemeralSteps && (
              <div
                className="sim-alert-banner"
                style={{
                  borderColor: "var(--partial)",
                  background: "var(--partial-bg)",
                  color: "var(--partial-fg)",
                }}
              >
                <span>
                  原本未読込（ブラウザ再起動後は本文抜粋を保持しません。SHA-256:{" "}
                  <code className="mono">
                    {selectedRun.telemetry.transcriptSha256.slice(0, 12)}…
                  </code>{" "}
                  と一致するファイルを再インポートすると本文を表示します）
                </span>
              </div>
            )}

            <section className="diag-table">
              <div className="hook-group-header">
                <span>Step Timeline ({selectedRun.telemetry.steps.length})</span>
                <span className="micro-tag mono">
                  sha256:{selectedRun.telemetry.transcriptSha256.slice(0, 8)}…
                </span>
              </div>
              {selectedRun.telemetry.steps.length === 0 ? (
                <div className="empty-state">ステップ摘要がありません。</div>
              ) : (
                selectedRun.telemetry.steps.map((step) => {
                  const eph = ephemeralSteps?.find((s) => s.lineNumber === step.lineNumber);
                  const anchored = selectedRun.evidenceAnchors.some(
                    (a) => a.lineNumber === step.lineNumber,
                  );
                  const hasErr = step.exitCode !== null && step.exitCode !== 0;
                  return (
                    <div
                      key={step.lineNumber}
                      className={`step-row ${anchored ? "anchored" : ""} ${hasErr ? "err" : ""}`}
                    >
                      <div className="step-row-top">
                        <span className="mono step-anchor-label tabular">
                          #L{step.lineNumber}
                          {step.stepIndex !== null ? ` · step ${step.stepIndex}` : ""}
                        </span>
                        <span className="step-type mono">
                          {step.type}
                          {step.toolNames.length > 0 ? ` (${step.toolNames.join(", ")})` : ""}
                        </span>
                        <span className="step-right tabular">
                          {step.inputTokens !== null && (
                            <span className="micro-tag">
                              in {step.inputTokens.toLocaleString()} / cache{" "}
                              {step.cacheReadTokens?.toLocaleString() ?? 0} / out{" "}
                              {step.outputTokens?.toLocaleString() ?? 0}
                            </span>
                          )}
                          {hasErr && (
                            <span className="pill pill-critical">exit {step.exitCode}</span>
                          )}
                          {step.truncatedFields.length > 0 && (
                            <span className="pill pill-partial">truncated</span>
                          )}
                          <button
                            type="button"
                            className={`preset-chip ${anchored ? "active" : ""}`}
                            onClick={() =>
                              void toggleAnchor(
                                step.lineNumber,
                                step.stepIndex,
                                `${step.toolNames.join(", ") || step.type}${hasErr ? ` exit ${step.exitCode}` : ""}`,
                              )
                            }
                          >
                            <Pin size={10} aria-hidden="true" />{" "}
                            {anchored ? "根拠固定済" : "根拠固定"}
                          </button>
                        </span>
                      </div>
                      {eph?.excerpt && <div className="step-excerpt mono">{eph.excerpt}</div>}
                    </div>
                  );
                })
              )}
            </section>
          </>
        )}
      </main>

      {/* Right Pane: Judgment, Tags, Note, Rubric & Export */}
      <aside className="right-pane">
        {!selectedRun ? (
          <div className="empty-state">ケース未選択</div>
        ) : (
          <>
            <section className="inspector-section">
              <div className="budget-header" style={{ marginBottom: 4 }}>
                <h3 className="inspector-path">
                  {selectedRun.caseId}
                  {selectedRun.variant ? ` (Variant ${selectedRun.variant})` : ""}
                </h3>
                <div style={{ display: "flex", gap: 6 }}>
                  {undoSnapshot && (
                    <button
                      type="button"
                      className="preset-chip"
                      title="直前の判定を元に戻す (z)"
                      onClick={() => {
                        void onUpdateRun(undoSnapshot.runId, { outcome: undoSnapshot.outcome });
                        setUndoSnapshot(null);
                      }}
                    >
                      <Undo2 size={11} /> 戻す
                    </button>
                  )}
                  <button
                    type="button"
                    className="preset-chip"
                    title="この記録を削除"
                    onClick={() => void onDeleteRun(selectedRun.id)}
                  >
                    <Trash2 size={11} />
                  </button>
                </div>
              </div>

              <div className="outcome-seg" role="group" aria-label="Outcome judgment">
                {(["unjudged", "pass", "fail", "inconclusive"] as const).map((o) => (
                  <button
                    key={o}
                    type="button"
                    className={`outcome-btn ${selectedRun.outcome === o ? `active ${o}` : ""}`}
                    onClick={() => void setOutcomeWithUndo(selectedRun, o)}
                  >
                    {outcomeShortLabel(o)}
                    {o === "pass"
                      ? " (1)"
                      : o === "fail"
                        ? " (2)"
                        : o === "inconclusive"
                          ? " (3)"
                          : ""}
                  </button>
                ))}
              </div>
            </section>

            <section className="inspector-section">
              <div className="sim-section-label">Pinned Evidence Anchors</div>
              {selectedRun.evidenceAnchors.length === 0 ? (
                <div
                  className="sim-micro-note"
                  style={{
                    color: selectedRun.outcome === "fail" ? "var(--warning)" : undefined,
                  }}
                >
                  {selectedRun.outcome === "fail"
                    ? "Fail 判定にはステップ行の根拠固定を推奨します。"
                    : "未固定（中央ペインの「根拠固定」で追加）"}
                </div>
              ) : (
                <div className="anchor-chip-list">
                  {selectedRun.evidenceAnchors.map((a) => (
                    <span key={a.lineNumber} className="anchor-chip mono">
                      #L{a.lineNumber}
                      {a.stepIndex !== null ? ` · step ${a.stepIndex}` : ""} ·{" "}
                      {a.summary || "evidence"}
                    </span>
                  ))}
                </div>
              )}
            </section>

            <section className="inspector-section">
              <div className="sim-section-label">Failure-Mode Tags</div>
              <div className="preset-row">
                {selectedRun.failureTags.map((tag) => (
                  <span key={tag} className="tag-chip mono">
                    {tag}
                    <button
                      type="button"
                      className="tag-icon-btn"
                      title="Rubric 項目へ昇格"
                      onClick={() => void handlePromoteTagToRubric(tag)}
                    >
                      <RotateCcw size={10} />
                    </button>
                    <button
                      type="button"
                      className="tag-icon-btn"
                      title="タグ削除"
                      onClick={() =>
                        void onUpdateRun(selectedRun.id, {
                          failureTags: selectedRun.failureTags.filter((t) => t !== tag),
                        })
                      }
                    >
                      <X size={10} />
                    </button>
                  </span>
                ))}
              </div>
              <div style={{ display: "flex", gap: 6 }}>
                <input
                  type="text"
                  className="sim-input mono"
                  value={newTag}
                  onChange={(e) => setNewTag(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void handleAddTag();
                    }
                  }}
                  placeholder="rule_ignored 等を追加"
                />
                <button type="button" className="btn-secondary" onClick={() => void handleAddTag()}>
                  <Plus size={12} /> 追加
                </button>
              </div>
            </section>

            <section className="inspector-section">
              <div className="sim-section-label">仮説メモ · エクスポート既定除外</div>
              <textarea
                className="contract-textarea"
                rows={3}
                value={noteDraft}
                onChange={(e) => setNoteDraft(e.target.value)}
                onBlur={() => {
                  if (noteDraft !== selectedRun.rootCauseNote) {
                    void onUpdateRun(selectedRun.id, { rootCauseNote: noteDraft });
                  }
                }}
                placeholder="原因仮説を記入（フォーカス解除で自動保存）"
              />
            </section>

            <section className="inspector-section">
              <div className="sim-section-label">
                Binary Rubric {latestRubric ? `(v${latestRubric.version})` : "(未作成)"}
              </div>
              {!latestRubric || latestRubric.criteria.length === 0 ? (
                <div className="sim-micro-note">
                  失敗タグの「昇格」アイコンから Rubric 項目を作成できます。
                </div>
              ) : (
                <div className="diag-table">
                  {latestRubric.criteria
                    .filter((c) => c.active)
                    .map((c) => {
                      const val = selectedRun.rubricChecks[c.id] ?? null;
                      return (
                        <button
                          key={c.id}
                          type="button"
                          className="rubric-row"
                          onClick={() => {
                            const nextVal = val === null ? true : val === true ? false : null;
                            void onUpdateRun(selectedRun.id, {
                              rubricVersion: latestRubric.version,
                              rubricChecks: {
                                ...selectedRun.rubricChecks,
                                [c.id]: nextVal,
                              },
                            });
                          }}
                        >
                          <span>{c.title}</span>
                          <span
                            className={`pill ${
                              val === true
                                ? "pill-verified"
                                : val === false
                                  ? "pill-critical"
                                  : "pill-muted"
                            }`}
                          >
                            {val === true ? "✓" : val === false ? "✕" : "—"}
                          </span>
                        </button>
                      );
                    })}
                </div>
              )}
            </section>

            <section className="fix-box" style={{ marginTop: "auto" }}>
              <label
                className="sim-micro-note"
                style={{ display: "flex", gap: 6, alignItems: "center" }}
              >
                <input
                  type="checkbox"
                  checked={includeSensitiveExport}
                  onChange={(e) => setIncludeSensitiveExport(e.target.checked)}
                />
                メモ・タグを出力に含める（既定は除外）
              </label>
              <div className="action-pair">
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() =>
                    downloadText(
                      "harness-eval.md",
                      buildEvalExportMarkdown(suite, {
                        includeSensitiveNotes: includeSensitiveExport,
                      }),
                      "text/markdown;charset=utf-8",
                    )
                  }
                >
                  <Download size={12} /> MD 出力
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() =>
                    downloadText(
                      "harness-eval.json",
                      buildEvalExportJson(suite, {
                        includeSensitiveNotes: includeSensitiveExport,
                      }),
                      "application/json;charset=utf-8",
                    )
                  }
                >
                  <Download size={12} /> JSON 出力
                </button>
              </div>
            </section>
          </>
        )}
      </aside>
    </div>
  );
}
