import { useRef, useState } from "react";
import {
  ArrowUpRight,
  Bug,
  Code2,
  Copy,
  FileText,
  FileUp,
  FolderOpen,
  Plus,
  ScanSearch,
  Trash2,
  Workflow,
} from "lucide-react";
import { useWorkflowStore } from "../store/workflowStore";
import { workflowTemplates } from "../data/templates";
import { parseWorkflowJson } from "../export/workflowJson";

const icons: Record<string, typeof Bug> = {
  bugfix: Bug,
  coding: Code2,
  report: FileText,
  "review-only": ScanSearch,
};

export function HomeScreen() {
  const {
    workflows,
    selectWorkflow,
    createWorkflow,
    importWorkflow,
    duplicateWorkflow,
    deleteWorkflow,
  } = useWorkflowStore();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [importError, setImportError] = useState("");

  const handleImportFile = async (file: File) => {
    const text = await file.text();
    const workflow = parseWorkflowJson(text);
    if (!workflow) {
      setImportError("workflow.json として読み込めませんでした。ファイルを確認してください。");
      return;
    }
    setImportError("");
    importWorkflow(workflow);
  };

  return (
    <main className="home-screen">
      <header className="home-header">
        <h1>
          <Workflow aria-hidden="true" size={25} />
          Harness Studio
        </h1>
        <button className="primary-button" type="button" onClick={() => createWorkflow()}>
          <Plus size={16} />
          新規作成
        </button>
      </header>
      <section className="home-section">
        <div className="home-intro">
          <h2>テンプレートから始める</h2>
          <p>
            エージェントに任せる作業と、完了を確かめる方法を設計します。Skill
            や実行用パックとして書き出せます。
          </p>
        </div>
        <div className="card-grid templates">
          {workflowTemplates.map((template) => {
            const Icon = icons[template.id] ?? Workflow;
            return (
              <button
                key={template.id}
                type="button"
                className={"template-card template-" + template.id}
                onClick={() => createWorkflow(template.id)}
              >
                <span className="template-icon">
                  <Icon size={20} aria-hidden="true" />
                  <ArrowUpRight size={16} aria-hidden="true" />
                </span>
                <strong>{template.name}</strong>
                <span className="template-description">{template.description}</span>
                <span className="template-tagline">{template.tagline}</span>
              </button>
            );
          })}
        </div>
      </section>
      <section className="home-section">
        <div className="home-section-title">
          <h2>
            保存したワークフロー <small>このブラウザのみ</small>
          </h2>
          <div className="home-section-actions">
            <button
              type="button"
              className="ghost-button"
              onClick={() => fileInputRef.current?.click()}
            >
              <FileUp size={15} aria-hidden="true" />
              workflow.json をインポート
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              hidden
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) {
                  void handleImportFile(file);
                }
                event.target.value = "";
              }}
            />
          </div>
        </div>
        {importError && <p className="import-error">{importError}</p>}
        {workflows.length === 0 ? (
          <p className="empty-state">
            テンプレートを選ぶか「新規作成」で空の設計を作ると、ここに自動保存されます。
          </p>
        ) : (
          <div className="card-grid">
            {workflows.map((workflow) => {
              const stepCount = workflow.blocks.reduce(
                (total, block) => total + (block.type === "step" ? 1 : block.steps.length),
                0,
              );
              const loopCount = workflow.blocks.filter((block) => block.type === "loop").length;
              return (
                <div key={workflow.id} className="workflow-card">
                  <button
                    type="button"
                    className="workflow-card-open"
                    onClick={() => selectWorkflow(workflow.id)}
                  >
                    <strong>{workflow.name}</strong>
                    <span className="template-description">
                      {workflow.description || "説明なし"}
                    </span>
                    <span className="workflow-card-meta">
                      {stepCount} ステップ{loopCount > 0 ? ` ・ ループ ${loopCount}` : ""}
                    </span>
                  </button>
                  <div className="workflow-card-actions">
                    <button type="button" title="開く" onClick={() => selectWorkflow(workflow.id)}>
                      <FolderOpen size={15} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      title="複製"
                      onClick={() => duplicateWorkflow(workflow.id)}
                    >
                      <Copy size={15} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      title="削除"
                      className="danger"
                      onClick={() => {
                        if (window.confirm(`「${workflow.name}」を削除しますか?`)) {
                          deleteWorkflow(workflow.id);
                        }
                      }}
                    >
                      <Trash2 size={15} aria-hidden="true" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </main>
  );
}
