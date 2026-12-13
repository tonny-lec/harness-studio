import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { workflowTemplates } from "../data/templates";
import { validateWorkflow } from "../utils/validateWorkflow";
import { buildAgentSkill } from "./exportAgentSkill";
import { buildClaudeCodePack } from "./exportClaudeCodePack";
import { buildCodexRunnerPack } from "./exportCodexRunnerPack";
import { parseWorkflowJson } from "./workflowJson";
import { buildBundleZip } from "./zipBundle";

describe("shipped templates", () => {
  it.each(workflowTemplates)(
    "exports all $id bundles without losing or overwriting files",
    async (template) => {
      const workflow = template.build();
      expect(validateWorkflow(workflow)).toEqual([]);
      for (const build of [buildAgentSkill, buildClaudeCodePack, buildCodexRunnerPack]) {
        const bundle = build(workflow);
        const zip = await JSZip.loadAsync(
          await buildBundleZip(bundle).generateAsync({ type: "uint8array" }),
          { checkCRC32: true },
        );
        expect(Object.values(zip.files).filter((entry) => !entry.dir)).toHaveLength(
          bundle.files.length,
        );
        for (const file of bundle.files)
          expect(await zip.file(file.path)?.async("string")).toBe(file.content);
        const json = await zip.file("workflow.json")?.async("string");
        expect(json && parseWorkflowJson(json)).toEqual(workflow);
      }
    },
  );
});
