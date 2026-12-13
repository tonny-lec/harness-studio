import { describe, expect, it } from "vitest";
import {
  buildSampleWorkflow,
  getFile,
  makeLoopBlock,
  makeStep,
  makeWorkflow,
} from "../test/fixtures";
import { buildAgentSkill, skillName } from "./exportAgentSkill";
import { parseWorkflowJson } from "./workflowJson";
import { buildClaudeCodePack } from "./exportClaudeCodePack";

describe("portable Agent Skill", () => {
  it("keeps one concise entry point and links to each step exactly once", () => {
    const flow = buildSampleWorkflow();
    const bundle = buildAgentSkill(flow);
    const name = skillName(flow);
    const root = getFile(bundle, name + "/SKILL.md");
    expect(root).toContain("name: " + name + "\n");
    expect(root).toContain("3 attempts");
    expect(root).toContain("UNRESOLVED");
    expect(root).not.toContain("関連コードを調査する。");
    expect(root).toContain(flow.context);
    const links = Array.from(root.matchAll(/\]\((references\/[^)]+)\)/g), (m) => m[1]);
    expect(links).toHaveLength(4);
    expect(bundle.files.map((f) => f.path)).toEqual([
      name + "/SKILL.md",
      ...links.map((link) => name + "/" + link),
      "workflow.json",
    ]);
    expect(getFile(bundle, name + "/" + links[0])).toContain("関連ファイルを列挙した");
    expect(getFile(bundle, name + "/" + links[2])).toContain("ビルドとテストが通っている");
    expect(parseWorkflowJson(getFile(bundle, "workflow.json"))).toEqual(flow);
    expect(
      bundle.files.some((f) => /\{\{TASK\}\}|\{\{UPSTREAM\}\}|\$ARGUMENTS/.test(f.content)),
    ).toBe(false);
  });
  it("distinguishes non-ASCII designs and stays within the skill name grammar", () => {
    const names = ["日本語のみ", "別の設計", "___a---b___", "abc-".repeat(100), "../"].map((name) =>
      skillName(makeWorkflow({ name })),
    );
    expect(new Set(names).size).toBe(names.length);
    for (const name of names) {
      expect(name.length).toBeLessThanOrEqual(64);
      expect(name).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    }
  });
  it("preserves implicit exit checks and keeps Markdown examples out of dynamic shell syntax", () => {
    const flow = makeWorkflow({
      name: 'A "name"\n---\nwrong: true',
      description: 'x\n---\nfield: "value"',
      context: "example !`pwd`\n```!\npwd\n```",
      blocks: [makeLoopBlock({ steps: [makeStep()], exitCondition: "申請書が完成" })],
    });
    const bundle = buildAgentSkill(flow);
    const root = bundle.files[0].content;
    expect(JSON.parse(root.split("\n")[2].slice("description: ".length))).toContain("field");
    expect(root).toContain("申請書が完成");
    for (const file of [...bundle.files, ...buildClaudeCodePack(flow).files].filter(
      (f) => f.path.endsWith("SKILL.md") || f.path.startsWith(".claude/"),
    )) {
      expect(file.content).not.toMatch(/!`|```!/);
    }
  });
});
