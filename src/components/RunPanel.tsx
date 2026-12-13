import { useEffect, useRef, useState } from "react";
import { FileUp, X } from "lucide-react";
import { stepKindPresets } from "../data/stepKinds";
import {
  packDigest,
  parseRunReport,
  summarize,
  turnErrors,
  type RunReport,
  type RunTurn,
} from "../export/runReport";
import type { Workflow } from "../types/workflow";
import type { BuilderSelection } from "./PipelineEditor";

type Props = {
  workflow: Workflow;
  onEdit: (selection: BuilderSelection) => void;
  reports: (RunReport | null)[];
  onChange: (index: number, report: RunReport | null) => void;
};

const statusLabel = {
  COMPLETED: "実行完了",
  FAILED: "不合格で停止",
  UNRESOLVED: "試行上限で停止",
  ERROR: "実行エラー",
};
const evidenceLabel = {
  passed: "コマンド成功",
  failed: "コマンド失敗",
  missing: "実行記録なし",
  stale: "検証後に変更",
  none: "",
};

function turnTarget(
  workflow: Workflow,
  turn: RunTurn,
): { name: string; selection: BuilderSelection } | undefined {
  const block = workflow.blocks[turn.unit - 1];
  if (!block) return;
  if (turn.kind === "judge" && block.type === "loop")
    return { name: block.name + " の終了判定", selection: { type: "loop", blockId: block.id } };
  const step = (block.type === "step" ? [block.step] : block.steps)[turn.step - 1];
  if (step?.kind === turn.kind)
    return { name: step.name, selection: { type: "step", stepId: step.id } };
}

function ReportCard({
  report,
  index,
  workflow,
  matched,
  onEdit,
  onChange,
}: Omit<Props, "reports"> & { report: RunReport | null; index: number; matched: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const load = async (file: File) => {
    setBusy(true);
    setError("");
    try {
      if (file.size > 5 * 1024 * 1024) throw Error("too large");
      const parsed = parseRunReport(await file.text());
      if (!parsed) throw Error("wrong format");
      onChange(index, parsed);
    } catch {
      setError("Codex Runner の run-report.json（5 MB 以下）を選んでください。");
    } finally {
      setBusy(false);
    }
  };
  const stats = report && summarize(report);
  const label = index === 0 ? "基準の実行" : "比較する実行";
  return (
    <article className="report-card">
      <header>
        <h3>{label}</h3>
        <input
          hidden
          type="file"
          accept=".json,application/json"
          ref={input}
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void load(file);
            event.target.value = "";
          }}
        />
        <button
          type="button"
          disabled={busy}
          className="ghost-button"
          onClick={() => input.current?.click()}
          aria-label={label + "を読み込む"}
        >
          <FileUp size={15} />
          {report ? "差し替え" : "読み込む"}
        </button>
        {report && (
          <button
            type="button"
            disabled={busy}
            className="ghost-button"
            aria-label={label + "を閉じる"}
            onClick={() => {
              onChange(index, null);
              setError("");
            }}
          >
            <X size={14} />
          </button>
        )}
      </header>
      {error && (
        <p className="import-error" role="alert">
          {error}
        </p>
      )}
      {report && stats ? (
        <>
          <div className="report-outcome">
            <strong className={report.status === "COMPLETED" ? "" : "is-failed"}>
              {statusLabel[report.status]}
            </strong>
            <code title={report.packDigest}>{report.packDigest.slice(0, 10)}</code>
          </div>
          <p>
            {matched
              ? "現在のパックと一致しています。工程名から編集できます。"
              : "現在のパックと一致を確認できないため、工程番号を表示します。"}
          </p>
          <dl className="report-metrics">
            <div>
              <dt>再試行</dt>
              <dd>{stats.retries} 回</dd>
            </div>
            <div>
              <dt>不合格</dt>
              <dd>{stats.failures} 件</dd>
            </div>
            <div>
              <dt>所要時間</dt>
              <dd>{(stats.durationMs / 1000).toFixed(1)} 秒</dd>
            </div>
            <div>
              <dt>入出力トークン</dt>
              <dd>{stats.tokens?.toLocaleString() ?? "不明"}</dd>
            </div>
          </dl>
          <ol className="report-turns">
            {report.turns.map((turn, i) => {
              const target = matched ? turnTarget(workflow, turn) : undefined;
              return (
                <li key={i}>
                  <span>
                    {turn.unit}.{turn.step || "判定"}
                  </span>
                  <div>
                    {target ? (
                      <button type="button" onClick={() => onEdit(target.selection)}>
                        {target.name}
                      </button>
                    ) : turn.kind === "judge" ? (
                      "終了判定"
                    ) : (
                      stepKindPresets[turn.kind].label
                    )}
                    <small>
                      {[
                        turn.attempt + " 回目",
                        turn.error ? turnErrors[turn.error] : evidenceLabel[turn.evidence],
                        turn.modelPass && turn.status === "FAIL" && "モデルは合格と判定",
                        turn.truncated && "引き継ぎ省略あり",
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </small>
                  </div>
                  <b className={["FAIL", "ERROR"].includes(turn.status) ? "is-failed" : ""}>
                    {turn.status}
                  </b>
                </li>
              );
            })}
          </ol>
        </>
      ) : (
        <p className="report-empty">
          {index === 0
            ? "最初の実行で、どの工程が止まったかを確認します。"
            : "指示や判定条件を見直した後の結果を並べられます。"}
        </p>
      )}
    </article>
  );
}

export function RunPanel({ workflow, reports, onChange, onEdit }: Props) {
  const [digest, setDigest] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    packDigest(workflow).then(
      (value) => {
        if (active) setDigest(value);
      },
      () => {
        if (active) setDigest(null);
      },
    );
    return () => {
      active = false;
    };
  }, [workflow]);
  return (
    <section className="reports">
      <h2>実行結果を振り返る</h2>
      <p>
        Codex Runner の <code>runs/…/run-report.json</code>{" "}
        を読み込みます。記録はこの画面でのみ保持し、一覧に戻ると破棄します。
      </p>
      <div className="report-grid">
        {reports.map((report, index) => (
          <ReportCard
            key={index}
            {...{ report, index, onChange, onEdit, workflow }}
            matched={digest === report?.packDigest}
          />
        ))}
      </div>
      <div className="report-guide">
        <h3>比較するときの注意</h3>
        <p>
          同じ課題・開始時点のコード・モデル・環境で試してください。パックの識別子は実行計画、ランナー本体、指示の内容を照合します。課題や環境の一致は確認できません。
        </p>
        <p>
          実行完了は成果物の正しさを保証しません。差分と独立したテストを確認し、別の課題でも改善が続くかを確かめましょう。
        </p>
      </div>
    </section>
  );
}
