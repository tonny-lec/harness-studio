import type { ValidationIssue, Workflow } from "../types/workflow";

export const MAX_ATTEMPTS = 10;

export function validateWorkflow(workflow: Workflow): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const error = (message: string, targetId?: string) =>
    issues.push({ id: `issue-${issues.length}`, severity: "error", message, targetId });

  if (!workflow.name.trim()) error("ワークフローに名前を付けてください。");
  if (!workflow.blocks.length) error("ステップを追加してください。");
  const ids = new Set<string>();
  const checkId = (id: string) => {
    if (!id.trim() || ids.has(id))
      error("ID が空か重複しています。元の JSON を確認してください。", id);
    ids.add(id);
  };

  for (const block of workflow.blocks) {
    checkId(block.id);
    if (block.type === "loop") {
      if (!block.steps.length) error(`「${block.name}」にステップを追加してください。`, block.id);
      else if (block.steps.some((step) => step.kind === "gate")) {
        if (block.steps[block.steps.length - 1].kind !== "gate")
          error(
            `「${block.name}」の最後にチェックを置き、最終成果物を確認してください。`,
            block.id,
          );
      } else if (!block.exitCondition.trim()) {
        error(`「${block.name}」にチェックか終了条件を設定してください。`, block.id);
      }
      if (
        !Number.isInteger(block.maxIterations) ||
        block.maxIterations < 1 ||
        block.maxIterations > MAX_ATTEMPTS
      )
        error(`「${block.name}」の試行回数は 1〜${MAX_ATTEMPTS} の整数にしてください。`, block.id);
    }
    for (const step of block.type === "step" ? [block.step] : block.steps) {
      checkId(step.id);
      if (!step.instruction.trim()) error(`「${step.name}」に指示を書いてください。`, step.id);
      const command = step.verifyCommand?.trim();
      if (
        step.kind === "gate" &&
        command &&
        (command.length > 300 || !/^[a-zA-Z0-9_./-][a-zA-Z0-9_./:@=, +%-]*$/.test(command))
      )
        error(
          `「${step.name}」の検証には、引用符や連結記号を使わない単一のコマンドを指定してください（半角300文字以内）。`,
          step.id,
        );
    }
  }
  return issues;
}
