import { useCallback, useEffect, useState } from "react";
import { computeAbComparison } from "../../core/evalComparison.js";
import type {
  EvalBindingState,
  EvalOutcome,
  EvalRunRecord,
  EvalSuiteState,
  EvalVariantSlot,
  HarnessSnapshot,
  RubricCriterion,
  TranscriptRunTelemetry,
} from "../../core/types.js";
import {
  StaleSnapshotError,
  createRubricVersionApi,
  deleteEvalRunApi,
  fetchEvalSuiteApi,
  importEvalRunApi,
  pinEvalVariantApi,
  updateEvalRunApi,
} from "../api.js";
import { DEMO_EPHEMERAL_STEPS, DEMO_EVAL_SUITE } from "../demoSnapshot.js";
import type { EphemeralStepEvidence } from "../transcriptParser.js";
import { AbComparisonPane } from "./AbComparisonPane.js";
import { OpenCodingPane } from "./OpenCodingPane.js";

type EvalSubView = "coding" | "ab";

interface EvaluateViewProps {
  snapshot: HarnessSnapshot;
  isDemoMode: boolean;
  onRescan: () => void;
}

export function EvaluateView({ snapshot, isDemoMode, onRescan }: EvaluateViewProps) {
  const [subView, setSubView] = useState<EvalSubView>("coding");
  const [suite, setSuite] = useState<EvalSuiteState>(DEMO_EVAL_SUITE);
  const [storagePathDisplay, setStoragePathDisplay] = useState("~/.harness-studio/evals/demo");
  const [ephemeralBySha, setEphemeralBySha] = useState<Record<string, EphemeralStepEvidence[]>>(
    () => (isDemoMode ? DEMO_EPHEMERAL_STEPS : {}),
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(!isDemoMode);

  const loadSuite = useCallback(async () => {
    if (isDemoMode) {
      setSuite(DEMO_EVAL_SUITE);
      setLoading(false);
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetchEvalSuiteApi();
      setSuite(res.suite);
      setStoragePathDisplay(res.storagePathDisplay);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Eval データの取得に失敗しました。");
    } finally {
      setLoading(false);
    }
  }, [isDemoMode]);

  useEffect(() => {
    void loadSuite();
  }, [loadSuite]);

  const handleError = async (err: unknown, fallback: string) => {
    if (err instanceof StaleSnapshotError) {
      setErrorMsg(`${err.message} 最新データを再読込しました。`);
      await loadSuite();
      return;
    }
    setErrorMsg(err instanceof Error ? err.message : fallback);
  };

  const handlePinVariant = async (slot: EvalVariantSlot) => {
    setErrorMsg(null);
    if (isDemoMode) {
      setSuite((prev) => ({
        ...prev,
        revision: prev.revision + 1,
        pinnedVariants: { ...prev.pinnedVariants, [slot]: snapshot.manifest },
      }));
      return;
    }
    try {
      const res = await pinEvalVariantApi({
        expectedRevision: suite.revision,
        slot,
        snapshotId: snapshot.snapshotId,
      });
      setSuite(res.suite);
      setStoragePathDisplay(res.storagePathDisplay);
    } catch (err) {
      await handleError(err, "Variant の固定に失敗しました。");
    }
  };

  const handleImportRun = async (params: {
    caseId: string;
    variant: EvalVariantSlot | null;
    bindingState: EvalBindingState;
    manifestHash: string | null;
    telemetry: TranscriptRunTelemetry;
    ephemeralSteps: EphemeralStepEvidence[];
  }): Promise<string | null> => {
    setErrorMsg(null);
    setEphemeralBySha((prev) => ({
      ...prev,
      [params.telemetry.transcriptSha256]: params.ephemeralSteps,
    }));

    if (isDemoMode) {
      const now = new Date().toISOString();
      const newId = `run_demo_${Date.now().toString(16)}`;
      const latestRubric =
        suite.rubricVersions.length > 0
          ? suite.rubricVersions[suite.rubricVersions.length - 1].version
          : null;
      const newRun: EvalRunRecord = {
        id: newId,
        caseId: params.caseId,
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
      setSuite((prev) => ({
        ...prev,
        revision: prev.revision + 1,
        runs: [newRun, ...prev.runs],
      }));
      return newId;
    }

    try {
      const res = await importEvalRunApi({
        expectedRevision: suite.revision,
        caseId: params.caseId,
        variant: params.variant,
        bindingState: params.bindingState,
        manifestHash: params.manifestHash,
        telemetry: params.telemetry,
      });
      setSuite(res.suite);
      setStoragePathDisplay(res.storagePathDisplay);
      return res.runId;
    } catch (err) {
      await handleError(err, "インポートに失敗しました。");
      return null;
    }
  };

  const handleUpdateRun = async (
    runId: string,
    patch: {
      outcome?: EvalOutcome;
      evidenceAnchors?: EvalRunRecord["evidenceAnchors"];
      failureTags?: string[];
      rootCauseNote?: string;
      rubricVersion?: number | null;
      rubricChecks?: Record<string, boolean | null>;
    },
  ) => {
    setErrorMsg(null);
    if (isDemoMode) {
      setSuite((prev) => ({
        ...prev,
        revision: prev.revision + 1,
        runs: prev.runs.map((r) =>
          r.id === runId ? { ...r, ...patch, updatedAt: new Date().toISOString() } : r,
        ),
      }));
      return;
    }
    try {
      const res = await updateEvalRunApi(runId, {
        expectedRevision: suite.revision,
        ...patch,
      });
      setSuite(res.suite);
      setStoragePathDisplay(res.storagePathDisplay);
    } catch (err) {
      await handleError(err, "注釈の保存に失敗しました。");
    }
  };

  const handleDeleteRun = async (runId: string) => {
    setErrorMsg(null);
    if (isDemoMode) {
      setSuite((prev) => ({
        ...prev,
        revision: prev.revision + 1,
        runs: prev.runs.filter((r) => r.id !== runId),
      }));
      return;
    }
    try {
      const res = await deleteEvalRunApi(runId, suite.revision);
      setSuite(res.suite);
      setStoragePathDisplay(res.storagePathDisplay);
    } catch (err) {
      await handleError(err, "削除に失敗しました。");
    }
  };

  const handleCreateRubricVersion = async (criteria: RubricCriterion[]) => {
    setErrorMsg(null);
    if (isDemoMode) {
      const nextVer =
        suite.rubricVersions.length > 0
          ? Math.max(...suite.rubricVersions.map((v) => v.version)) + 1
          : 1;
      setSuite((prev) => ({
        ...prev,
        revision: prev.revision + 1,
        rubricVersions: [
          ...prev.rubricVersions,
          { version: nextVer, createdAt: new Date().toISOString(), criteria },
        ],
      }));
      return;
    }
    try {
      const res = await createRubricVersionApi({
        expectedRevision: suite.revision,
        criteria,
      });
      setSuite(res.suite);
      setStoragePathDisplay(res.storagePathDisplay);
    } catch (err) {
      await handleError(err, "Rubric の保存に失敗しました。");
    }
  };

  const comparison = computeAbComparison(suite);

  return (
    <div className="simulate-shell">
      <div className="sim-subbar">
        <div className="segmented-switch" role="tablist" aria-label="Evaluate subviews">
          <button
            type="button"
            role="tab"
            aria-selected={subView === "coding"}
            className={`seg-btn ${subView === "coding" ? "active" : ""}`}
            onClick={() => setSubView("coding")}
          >
            Open Coding &amp; Rubrics
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subView === "ab"}
            className={`seg-btn ${subView === "ab" ? "active" : ""}`}
            onClick={() => setSubView("ab")}
          >
            Harness A/B Comparison
          </button>
        </div>

        {subView === "coding" ? (
          <div className="eval-strip-chips">
            <span className="pill pill-muted">原本: ブラウザメモリのみ</span>
            <span className="pill pill-muted mono" title="Git 管理外の所有者限定ディレクトリに保存">
              注釈: {storagePathDisplay}
            </span>
            <span className="sim-micro-note">
              Keys: j/k 移動 · 1 Pass · 2 Fail · 3 判定不能 · z 戻す
            </span>
          </div>
        ) : (
          <div className="eval-strip-chips">
            {comparison.isSmallSample && (
              <span className="pill pill-partial tabular">
                小標本 (n={comparison.pairedCount}) — 勝者断定不可
              </span>
            )}
            <span className="pill pill-muted">紐付け: 手動紐付け / 未紐付け</span>
            <span className="pill pill-muted">ペア方針: caseId 最新一致</span>
          </div>
        )}
      </div>

      {errorMsg && (
        <div className="sim-alert-banner" style={{ margin: "8px 16px 0" }}>
          <span>{errorMsg}</span>
          <button type="button" className="btn-secondary" onClick={onRescan}>
            Rescan
          </button>
        </div>
      )}

      {loading ? (
        <div className="empty-state" style={{ padding: 32 }}>
          Eval データを読み込み中...
        </div>
      ) : subView === "coding" ? (
        <OpenCodingPane
          snapshot={snapshot}
          suite={suite}
          ephemeralBySha={ephemeralBySha}
          onImportRun={handleImportRun}
          onUpdateRun={handleUpdateRun}
          onDeleteRun={handleDeleteRun}
          onCreateRubricVersion={handleCreateRubricVersion}
        />
      ) : (
        <AbComparisonPane
          snapshot={snapshot}
          suite={suite}
          comparison={comparison}
          ephemeralBySha={ephemeralBySha}
          onPinVariant={handlePinVariant}
        />
      )}
    </div>
  );
}
