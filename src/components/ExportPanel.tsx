import { useMemo, useState } from "react";
import { AlertTriangle, Clipboard, Download } from "lucide-react";
import { buildAgentSkill } from "../export/exportAgentSkill";
import type { BuilderSelection } from "./PipelineEditor";
import type { Workflow } from "../types/workflow";
import { validateWorkflow } from "../utils/validateWorkflow";
import type { ExportBundle } from "../export/bundleTypes";
import { buildCodexRunnerPack, maxRunnerTurns } from "../export/exportCodexRunnerPack";
import { buildClaudeCodePack } from "../export/exportClaudeCodePack";
import { buildWorkflowJson } from "../export/workflowJson";
import { downloadBundleZip } from "../export/zipBundle";
import { fileSlug } from "../export/plan";

type ExportTarget = "agent-skill" | "codex-runner" | "claude-code-pack" | "workflow-json";

const targetLabels: Record<ExportTarget, { label: string; hint: string }> = {
  "agent-skill": {
    label: "Agent Skill",
    hint: "Codex・Claude Code・Copilot で、必要な手順を呼び出す。",
  },
  "codex-runner": {
    label: "Codex Runner",
    hint: "判定と試行回数をプログラムで制御し、実行結果を記録する。",
  },
  "claude-code-pack": {
    label: "Claude Code Pack",
    hint: "従来の /harness-run や個別コマンドを使う。",
  },
  "workflow-json": {
    label: "workflow.json",
    hint: "編集中の設計を保存し、再読み込みする。",
  },
};

type ExportPanelProps = {
  workflow: Workflow;
  onEdit: (selection: BuilderSelection) => void;
};

export function ExportPanel({ workflow, onEdit }: ExportPanelProps) {
  const [target, setTarget] = useState<ExportTarget>("agent-skill");
  const [selectedFilePath, setSelectedFilePath] = useState<string | null>(null);
  const [status, setStatus] = useState<string>("");

  const issues = useMemo(() => validateWorkflow(workflow), [workflow]);
  const errors = issues.filter((issue) => issue.severity === "error");

  const bundle: ExportBundle | null = useMemo(() => {
    if (target === "agent-skill") return buildAgentSkill(workflow);
    if (target === "codex-runner") {
      return buildCodexRunnerPack(workflow);
    }
    if (target === "claude-code-pack") {
      return buildClaudeCodePack(workflow);
    }
    return null;
  }, [target, workflow]);

  const jsonContent = useMemo(
    () => `${JSON.stringify(buildWorkflowJson(workflow), null, 2)}\n`,
    [workflow],
  );

  const selectedFile =
    bundle?.files.find((file) => file.path === selectedFilePath) ?? bundle?.files[0] ?? null;
  const previewContent = bundle ? (selectedFile?.content ?? "") : jsonContent;

  const blocked = !!bundle && errors.length > 0;

  const showIssue = (id?: string) => {
    for (const block of workflow.blocks) {
      if (block.type === "loop" && block.id === id)
        return onEdit({ type: "loop", blockId: block.id });
      if (
        id &&
        (block.type === "step" ? block.step.id === id : block.steps.some((step) => step.id === id))
      )
        return onEdit({ type: "step", stepId: id });
    }
    onEdit(null);
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(previewContent);
      setStatus("コピーしました");
    } catch {
      setStatus("コピーに失敗しました");
    }
  };

  const handleDownload = async () => {
    try {
      if (bundle) {
        await downloadBundleZip(bundle);
      } else {
        const blob = new Blob([jsonContent], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = `${fileSlug(workflow.name, "workflow")}-workflow.json`;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        URL.revokeObjectURL(url);
      }
      setStatus("ダウンロードしました");
    } catch {
      setStatus("ダウンロードに失敗しました");
    }
  };

  return (
    <section className="export-panel">
      <div className="export-target-row">
        {(Object.keys(targetLabels) as ExportTarget[]).map((candidate) => (
          <button
            key={candidate}
            type="button"
            aria-pressed={target === candidate}
            className={`export-target${target === candidate ? " is-active" : ""}`}
            onClick={() => {
              setTarget(candidate);
              setSelectedFilePath(null);
              setStatus("");
            }}
          >
            <strong>{targetLabels[candidate].label}</strong>
            <span>{targetLabels[candidate].hint}</span>
          </button>
        ))}
      </div>

      {blocked ? (
        <div className="issue-banner is-error" role="alert">
          <AlertTriangle size={16} aria-hidden="true" />
          <div>
            <strong>
              ZIP の書き出し前に修正が必要です。下書きは workflow.json で保存できます。
            </strong>
            <ul>
              {errors.map((issue) => (
                <li key={issue.id}>
                  <button type="button" onClick={() => showIssue(issue.targetId)}>
                    {issue.message}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </div>
      ) : (
        <div className="export-guide">
          {target === "agent-skill" && bundle && (
            <>
              <strong>
                展開して <code>{bundle.name}/</code> だけを配置
              </strong>
              <p>
                Codex は <code>.agents/skills/</code> に置いて <code>${bundle.name}</code>、Claude
                Code は <code>.claude/skills/</code> に置いて <code>/{bundle.name}</code>{" "}
                で呼び出します。Copilot は <code>.github/skills/</code> に対応しています。
              </p>
              <p>
                判定・試行上限はエージェントへの指示です。導入前に内容と同名フォルダの有無を確認してください。
              </p>
            </>
          )}
          {target === "codex-runner" && (
            <>
              <strong>対象とは別の場所に展開し、内容を確認してから実行</strong>
              <p>
                <code>npm install</code> → Codex の認証 →{" "}
                <code>node run.mjs --dir /path/to/repo "タスク"</code>
              </p>
              <p>
                再試行と終了判定を含めて最大 {maxRunnerTurns(workflow)}{" "}
                ターンです。対象のコードを変更でき、費用の上限はありません。完了後の run-report.json
                は「実行結果」で読み込めます。
              </p>
            </>
          )}
          {target === "claude-code-pack" && (
            <p>
              既存の設定と照合し、必要なファイルだけを追加してください。判定と上限は Claude
              への指示です。
            </p>
          )}
          {target === "workflow-json" && (
            <p>設計のバックアップ用です。未完成の手順も保存でき、一覧から再読み込みできます。</p>
          )}
        </div>
      )}

      <div className="export-actions-row">
        <button
          type="button"
          className="primary-button"
          disabled={blocked}
          onClick={handleDownload}
        >
          <Download size={16} aria-hidden="true" />
          {bundle ? "ZIPをダウンロード" : "JSONをダウンロード"}
        </button>
        <button type="button" className="ghost-button" disabled={blocked} onClick={handleCopy}>
          <Clipboard size={16} aria-hidden="true" />
          表示中の内容をコピー
        </button>
        {status && (
          <span className="status-text" role="status">
            {status}
          </span>
        )}
      </div>

      {bundle ? (
        <div className="export-bundle-layout">
          <aside className="export-file-list" aria-label="パッケージ内ファイル">
            <ul>
              {bundle.files.map((file) => (
                <li key={file.path}>
                  <button
                    type="button"
                    className={
                      file.path === (selectedFile?.path ?? "")
                        ? "export-file-item is-active"
                        : "export-file-item"
                    }
                    onClick={() => {
                      setSelectedFilePath(file.path);
                      setStatus("");
                    }}
                  >
                    {file.path}
                  </button>
                </li>
              ))}
            </ul>
          </aside>
          <pre>{previewContent}</pre>
        </div>
      ) : (
        <pre className="export-json-preview">{previewContent}</pre>
      )}
    </section>
  );
}
