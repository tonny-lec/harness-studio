import { describe, expect, it } from "vitest";
import type { ParsedHookHandlerRecord } from "../../core/adapter.js";
import type { CliPermissionsEvaluation } from "../../core/types.js";
import { simulateHooksDryRun, validateHookContract } from "./simulateHooks.js";
import { validateHooksJson } from "./validators.js";

const UNEVALUATED_PERMS: CliPermissionsEvaluation = {
  evaluated: false,
  sourcePath: "~/.gemini/antigravity-cli/settings.json",
  status: "not_evaluated",
  mappedAction: "command",
  decision: "not_evaluated",
  counts: { deny: 0, ask: 0, allow: 0 },
  matchedRules: [],
  applicableRulesCount: 0,
  invalidRuleCount: 0,
  note: "未評価",
};

describe("simulateHooksDryRun & validateHooksJson", () => {
  it("preserves per-hook enabled state and excludes shell commands from IR", () => {
    const json = JSON.stringify({
      "safety-gate": {
        PreToolUse: [
          {
            matcher: "run_command|view_file",
            hooks: [{ type: "command", command: "echo SECRET_CMD", timeout: 10 }],
          },
        ],
      },
      "disabled-hook": {
        enabled: false,
        PreToolUse: [
          {
            matcher: "*",
            hooks: [{ type: "command", command: "echo OFF_CMD" }],
          },
        ],
      },
    });

    const parsed = validateHooksJson(json);
    expect(parsed.meta.enabled).toBe(true);
    expect(parsed.handlers).toHaveLength(2);
    expect(JSON.stringify(parsed.handlers)).not.toContain("SECRET_CMD");
    expect(JSON.stringify(parsed.handlers)).not.toContain("OFF_CMD");

    const records: ParsedHookHandlerRecord[] = parsed.handlers.map((h, i) => ({
      id: `h_${i}`,
      sourceItemId: "item_hooks",
      sourcePath: ".agents/hooks.json",
      sourceLabel: "Workspace (.agents/hooks.json)",
      scope: "workspace",
      ...h,
    }));
    records.push({
      id: "h_misplaced",
      sourceItemId: "item_plugin",
      sourcePath: ".agents/plugins/team/hooks/hooks.json",
      sourceLabel: "Plugin (team)",
      scope: "workspace",
      hookName: "team",
      event: "unknown",
      groupIndex: 0,
      handlerIndex: 0,
      enabled: false,
      matcher: null,
      timeoutSeconds: null,
      isDefaultTimeout: false,
      isMisplaced: true,
    });

    const sim = simulateHooksDryRun({
      snapshotId: "snap_1",
      hookHandlers: records,
      event: "PreToolUse",
      toolName: "run_command",
      cliPermissions: UNEVALUATED_PERMS,
    });

    expect(sim.orderGuaranteed).toBe(false);
    expect(sim.matchedCount).toBe(1);
    expect(sim.skippedCount).toBe(1);
    expect(sim.invalidCount).toBe(1);
    expect(sim.serialTimeoutSeconds).toBe(10);
    expect(sim.incompleteTimeout).toBe(true);
    expect(JSON.stringify(sim)).not.toContain("SECRET_CMD");
  });

  it("defaults omitted timeout to 30s", () => {
    const records: ParsedHookHandlerRecord[] = [
      {
        id: "h_default",
        sourceItemId: "item_1",
        sourcePath: ".agents/hooks.json",
        sourceLabel: "Workspace",
        scope: "workspace",
        hookName: "audit",
        event: "PreToolUse",
        groupIndex: 0,
        handlerIndex: 0,
        enabled: true,
        matcher: "*",
        timeoutSeconds: 30,
        isDefaultTimeout: true,
      },
    ];
    const sim = simulateHooksDryRun({
      snapshotId: "snap_1",
      hookHandlers: records,
      event: "PreToolUse",
      toolName: "read_file",
      cliPermissions: UNEVALUATED_PERMS,
    });
    expect(sim.serialTimeoutSeconds).toBe(30);
    expect(sim.handlers[0].isDefaultTimeout).toBe(true);
  });
});

describe("validateHookContract", () => {
  it("catches unknown top-level keys and flat systemMessage in PreInvocation", () => {
    const res = validateHookContract(
      "PreInvocation",
      JSON.stringify({ additionalContext: "bad", systemMessage: "flat" }),
    );
    expect(res.valid).toBe(false);
    expect(res.issues.map((i) => i.pointer)).toEqual(
      expect.arrayContaining(["$.additionalContext", "$.systemMessage"]),
    );
  });

  it("validates nested injectSteps across SessionStart/PreInvocation/PostInvocation", () => {
    const bad = validateHookContract(
      "SessionStart",
      JSON.stringify({ injectSteps: [{ systemMessage: "not-an-object" }] }),
    );
    expect(bad.valid).toBe(false);
    expect(bad.issues[0].pointer).toBe("$.injectSteps[0].systemMessage");

    const ok = validateHookContract(
      "PreInvocation",
      JSON.stringify({
        injectSteps: [{ systemMessage: { systemMessage: "ok" } }],
        terminationBehavior: "",
      }),
    );
    expect(ok.valid).toBe(true);
  });

  it("treats unknown keys in PreToolUse with valid decision as warning", () => {
    const res = validateHookContract(
      "PreToolUse",
      JSON.stringify({ decision: "deny", extraUnknown: true }),
    );
    expect(res.valid).toBe(true);
    expect(res.issues.some((i) => i.severity === "warning" && i.pointer === "$.extraUnknown")).toBe(
      true,
    );
  });

  it("validates Stop decision requirement and PostToolUse overwriteResult", () => {
    expect(validateHookContract("Stop", JSON.stringify({ reason: "wait" })).valid).toBe(false);
    expect(validateHookContract("Stop", JSON.stringify({ decision: "continue" })).valid).toBe(true);
    expect(
      validateHookContract("PostToolUse", JSON.stringify({ overwriteResult: "ok" })).valid,
    ).toBe(true);
    expect(validateHookContract("PostToolUse", JSON.stringify({ unknown: 1 })).valid).toBe(false);
  });
});
