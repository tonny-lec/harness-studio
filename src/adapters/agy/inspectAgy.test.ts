import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { BoundedReader } from "../../core/boundedReader.js";
import { agyAdapter } from "./inspectAgy.js";

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function write(filePath: string, content: string): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, content, "utf8");
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

describe("agyAdapter.inspect", () => {
  it("resolves hierarchy, @include expansion, 24KB cap, blocked external ref, and standalone frontmatter", async () => {
    const repo = await makeTempDir("hs-agy-repo-");
    const globalDir = await makeTempDir("hs-agy-global-");

    // Root standalone AGENTS.md with noisy YAML frontmatter
    await write(
      path.join(repo, "AGENTS.md"),
      "---\nname: root\n---\n# Root rules\nKeep it small.\n",
    );
    // Nested GEMINI.md
    await write(path.join(repo, "packages/app/GEMINI.md"), "# Nested app rules\n");
    // Coexisting CLAUDE.md
    await write(path.join(repo, "CLAUDE.md"), "# Claude rules\n");

    // Included child file pushing architecture.md past 24,000 B
    const bigLine = "rule-line-" + "x".repeat(90) + "\n";
    await write(path.join(repo, ".agents/rules/docs/api.md"), bigLine.repeat(260));
    await write(
      path.join(repo, ".agents/rules/architecture.md"),
      [
        "# Architecture",
        "Plain @README.md should NOT be expanded.",
        "```md",
        "@[ignored](./docs/api.md)",
        "```",
        "@[api-contracts](./docs/api.md)",
        "@[org-sec](~/shared-org/security.md)",
      ].join("\n"),
    );

    const reader = new BoundedReader({ homeDir: globalDir });
    const { snapshot } = await agyAdapter.inspect(
      {
        repoRoot: repo,
        targetCwd: path.join(repo, "packages/app"),
        globalRoot: globalDir,
        includeGlobal: true,
      },
      reader,
    );

    expect(snapshot.coverage.status).toBe("partial");
    expect(snapshot.coverage.blockedCount).toBe(1);

    const arch = snapshot.items.find((i) => i.displayPath === ".agents/rules/architecture.md");
    expect(arch).toBeDefined();
    expect(arch?.truncated).toBe(true);
    expect(arch?.expandedBytes).toBeGreaterThan(24_000);
    expect(arch?.includeSegments.some((s) => s.status === "blocked")).toBe(true);
    expect(arch?.includeSegments.some((s) => s.label === "ignored")).toBe(false);

    expect(snapshot.items.some((i) => i.displayPath === "packages/app/GEMINI.md")).toBe(true);
    const claude = snapshot.items.find((i) => i.category === "coexisting");
    expect(claude?.displayPath).toBe("CLAUDE.md");
    expect(claude?.budgetDisposition).toBe("not_applicable");

    expect(snapshot.diagnostics.some((d) => d.code === "RULE_CAP_EXCEEDED")).toBe(true);
    expect(snapshot.diagnostics.some((d) => d.code === "STANDALONE_FRONTMATTER")).toBe(true);
    expect(snapshot.diagnostics.some((d) => d.code === "RULE_INCLUDE_BLOCKED")).toBe(true);
  });

  it("detects @include cycles cleanly without infinite recursion", async () => {
    const repo = await makeTempDir("hs-agy-cycle-");
    await write(path.join(repo, ".agents/rules/a.md"), "# A\n@[b](./b.md)\n");
    await write(path.join(repo, ".agents/rules/b.md"), "# B\n@[a](./a.md)\n");

    const reader = new BoundedReader();
    const { snapshot } = await agyAdapter.inspect(
      { repoRoot: repo, targetCwd: repo, globalRoot: null, includeGlobal: false },
      reader,
    );

    expect(snapshot.diagnostics.some((d) => d.code === "RULE_INCLUDE_CYCLE")).toBe(true);
  });

  it("validates skills, plugins (misplaced hooks/hooks.json + config.json override), hooks.json, and MCP redaction", async () => {
    const repo = await makeTempDir("hs-agy-ext-");
    const globalDir = await makeTempDir("hs-agy-global-");

    // Workspace skill shadows global skill; missing description -> Critical
    await write(
      path.join(repo, ".agents/skills/deploy-runbook/SKILL.md"),
      `---\nname: deploy-runbook\ndescription: Deploy runbook\n---\n${"line\n".repeat(1500)}`,
    );
    await write(
      path.join(globalDir, "skills/deploy-runbook/SKILL.md"),
      "---\nname: deploy-runbook\ndescription: Global copy\n---\nBody\n",
    );
    await write(path.join(repo, ".agents/skills/broken-skill/SKILL.md"), "# No frontmatter\n");

    // Native plugin with misplaced hooks/hooks.json
    await write(
      path.join(repo, ".agents/plugins/team-checks/plugin.json"),
      JSON.stringify({ name: "team-checks" }),
    );
    await write(
      path.join(repo, ".agents/plugins/team-checks/hooks/hooks.json"),
      JSON.stringify({ gate: { PreToolUse: [{ matcher: "*", hooks: [{ command: "echo hi" }] }] } }),
    );

    // Global plugin disabled via config.json override
    await write(
      path.join(globalDir, "plugins/unused-kit/plugin.json"),
      JSON.stringify({ name: "unused-kit" }),
    );
    await write(
      path.join(globalDir, "config.json"),
      JSON.stringify({ plugins: { "unused-kit": { enabled: false } } }),
    );

    // Invalid workspace hooks.json (PreToolUse missing matcher wrapper + bad event)
    await write(
      path.join(repo, ".agents/hooks.json"),
      JSON.stringify({
        badHook: {
          PreToolUse: [{ command: "echo nope" }],
          NotARealEvent: [{ command: "echo nope" }],
        },
      }),
    );

    // MCP config with secret env value + legacy /sse endpoint + embedded URL creds
    const secretValue = "SUPER_SECRET_TOKEN_XYZ_98765";
    await write(
      path.join(globalDir, "mcp_config.json"),
      JSON.stringify({
        mcpServers: {
          "sqlite-local": {
            command: "/usr/local/bin/sqlite-mcp",
            args: ["/tmp/db.sqlite"],
            env: { API_TOKEN: secretValue, DB_READONLY: "true" },
          },
          "legacy-sse": {
            url: "https://user:pass@legacy.example.com/sse?token=abc",
          },
        },
      }),
    );

    const reader = new BoundedReader({ homeDir: globalDir });
    const { snapshot, contentById } = await agyAdapter.inspect(
      {
        repoRoot: repo,
        targetCwd: repo,
        globalRoot: globalDir,
        includeGlobal: true,
      },
      reader,
    );

    // Secrets must NEVER appear anywhere in snapshot or contentById.
    const serialized = JSON.stringify(snapshot);
    expect(serialized).not.toContain(secretValue);
    expect(serialized).not.toContain("user:pass");
    expect(serialized).not.toContain("token=abc");
    for (const val of contentById.values()) {
      expect(val).not.toContain(secretValue);
      expect(val).not.toContain("user:pass");
    }

    const sqlite = snapshot.items.find((i) => i.name === "sqlite-local");
    expect(sqlite?.mcpMeta?.envKeys).toEqual(["API_TOKEN", "DB_READONLY"]);

    const shadowedSkill = snapshot.items.find(
      (i) => i.category === "skill" && i.scope === "global" && i.name === "deploy-runbook",
    );
    expect(shadowedSkill?.status).toBe("shadowed");

    const disabledPlugin = snapshot.items.find((i) => i.name === "unused-kit");
    expect(disabledPlugin?.status).toBe("disabled");

    const codes = new Set(snapshot.diagnostics.map((d) => d.code));
    expect(codes.has("SKILL_BODY_LARGE")).toBe(true);
    expect(codes.has("SKILL_MISSING_FRONTMATTER")).toBe(true);
    expect(codes.has("PLUGIN_HOOKS_MISPLACED")).toBe(true);
    expect(codes.has("HOOK_MATCHER_WRAPPER_MISSING")).toBe(true);
    expect(codes.has("HOOK_UNKNOWN_EVENT")).toBe(true);
    expect(codes.has("MCP_LEGACY_SSE")).toBe(true);
  });

  it("demotes largest eligible always-on rules when estimated tokens exceed 20,000", async () => {
    const repo = await makeTempDir("hs-agy-budget-");
    // Use diverse realistic content (not repetitive "a") so BPE token counts exceed 20,000.
    const makeUniqueRule = (prefix: string, lines: number) =>
      Array.from(
        { length: lines },
        (_, i) => `- [${prefix}#${i}] if (val_${i} !== null) { check_${i}(req_${i}); }`,
      ).join("\n");

    await write(path.join(repo, ".agents/rules/r1.md"), makeUniqueRule("r1", 270));
    await write(path.join(repo, ".agents/rules/r2.md"), makeUniqueRule("r2", 270));
    await write(path.join(repo, ".agents/rules/r3.md"), makeUniqueRule("r3", 270));
    await write(path.join(repo, ".agents/rules/r4.md"), makeUniqueRule("r4", 330));

    const reader = new BoundedReader();
    const { snapshot } = await agyAdapter.inspect(
      { repoRoot: repo, targetCwd: repo, globalRoot: null, includeGlobal: false },
      reader,
    );

    expect(snapshot.budget.precision).toBe("estimated");
    expect(snapshot.budget.estimator).toBe("bpe-o200k_base");
    expect(snapshot.budget.estimatedUsedTokens).toBeLessThanOrEqual(20_000);
    const demoted = snapshot.items.filter((i) => i.status === "pointer_demoted");
    expect(demoted.map((i) => i.name)).toEqual(["r4.md"]);
    expect(snapshot.diagnostics.some((d) => d.code === "RULES_BUDGET_DEMOTED")).toBe(true);
  });
});
