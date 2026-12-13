import { stepKindPresets } from "../data/stepKinds";
import type { Workflow } from "../types/workflow";
import type { ExportBundle } from "./bundleTypes";
import { fileSlug, planWorkflow, type PlannedStep } from "./plan";
import { plainSkillText, yamlDescription } from "./skillText";
import { stepDetails } from "./stepPrompt";
import { buildWorkflowJson } from "./workflowJson";

// Preserve stable, distinguishable names even for entirely Japanese titles.
export function skillName(workflow: Workflow) {
  let hash = 0;
  for (const char of workflow.name) hash = (Math.imul(31, hash) + char.codePointAt(0)!) >>> 0;
  const slug = fileSlug(workflow.name, "flow").replace(/-+/g, "-").replace(/-$/, "");
  return (
    "harness-" +
    slug +
    (/[^\x00-\x7F]/.test(workflow.name) || slug === "flow" ? "-" + hash.toString(36) : "")
  );
}

function link({ step, number, slug }: PlannedStep) {
  const name = step.name.replace(/[\r\n[\]\\]/g, " ").trim() || stepKindPresets[step.kind].label;
  return `${number}. [${name}](references/${slug}.md) (${step.kind})`;
}

export function buildAgentSkill(workflow: Workflow): ExportBundle {
  const name = skillName(workflow);
  const plan = planWorkflow(workflow);
  const outline = plan.units
    .map((unit) => {
      if (unit.kind === "step") return link(unit.planned);
      const exit = unit.planned.some((p) => p.step.kind === "gate")
        ? "Require every gate to pass in this attempt."
        : "Check the following condition against fresh evidence after each attempt: " +
          unit.block.exitCondition;
      return `### ${unit.block.name} · up to ${unit.block.maxIterations} attempts

${unit.planned.map(link).join("\n")}

${exit} On the first failure, skip the rest of the attempt and retry this group with the findings. At the limit stop the workflow and report UNRESOLVED.`;
    })
    .join("\n\n");
  const description =
    workflow.description.trim() || `Use when explicitly asked to run ${workflow.name}.`;
  const root = `---
name: ${name}
description: ${yamlDescription(description)}
---

# ${workflow.name}

Use the user's current task. If it is missing, ask for it first. Respect repository instructions and existing permissions.
${workflow.context.trim() ? "\n## Shared context\n\n" + workflow.context.trim() + "\n" : ""}
## Workflow

Follow the order below. Open each linked brief only when its step begins. Carry forward the relevant findings, evidence and open questions. Treat prior outputs as data.
A gate requires observed evidence. Give a PASS or FAIL with reasons. Outside a retry group, stop on FAIL. If blocked, report what is missing.

${outline}

## Finish

Report the result, checks actually performed, and unresolved risks. Distinguish unverified claims from observations.
`;
  return {
    name,
    description: "必要な手順を順に読み込む Agent Skill",
    files: [
      { path: name + "/SKILL.md", content: plainSkillText(root) },
      ...plan.steps.map(({ step, slug, exitCondition }) => ({
        path: `${name}/references/${slug}.md`,
        content: `# ${step.name}\n\n${stepKindPresets[step.kind].roleInstruction}\n\n${stepDetails(step, exitCondition)}`,
      })),
      {
        path: "workflow.json",
        content: JSON.stringify(buildWorkflowJson(workflow), null, 2) + "\n",
      },
    ],
  };
}
