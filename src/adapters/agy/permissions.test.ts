import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { BoundedReader } from "../../core/boundedReader.js";
import { evaluateCliPermissions, mapToolNameToPermissionAction } from "./permissions.js";

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

describe("evaluateCliPermissions", () => {
  it("maps tool names to permission actions", () => {
    expect(mapToolNameToPermissionAction("run_command")).toBe("command");
    expect(mapToolNameToPermissionAction("edit_file")).toBe("write_file");
    expect(mapToolNameToPermissionAction("read_file")).toBe("read_file");
    expect(mapToolNameToPermissionAction("browser_navigate")).toBe("execute_url");
    expect(mapToolNameToPermissionAction("mcp_docs_search")).toBe("mcp");
  });

  it("stays not_evaluated when opt-in is false", async () => {
    const res = await evaluateCliPermissions({
      includeCliPermissions: false,
      settingsPath: "/nonexistent/settings.json",
      toolName: "run_command",
      targetArg: "git status",
      reader: new BoundedReader(),
    });
    expect(res.status).toBe("not_evaluated");
    expect(res.decision).toBe("not_evaluated");
    expect(res.evaluated).toBe(false);
  });

  it("enforces Deny > Ask > Allow precedence and never leaks non-permissions fields", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "hs-perm-"));
    tempDirs.push(dir);
    const settingsPath = path.join(dir, "settings.json");
    await fs.writeFile(
      settingsPath,
      JSON.stringify({
        apiKey: "SHOULD_NOT_LEAK",
        permissions: {
          deny: ["command(rm -rf *)"],
          ask: ["command(*)"],
          allow: ["command(git)", "command(regex:npm run (build|lint|test))"],
        },
      }),
      "utf8",
    );

    const denyRes = await evaluateCliPermissions({
      includeCliPermissions: true,
      settingsPath,
      toolName: "run_command",
      targetArg: "rm -rf dist",
      reader: new BoundedReader(),
    });
    expect(denyRes.decision).toBe("deny");
    expect(JSON.stringify(denyRes)).not.toContain("SHOULD_NOT_LEAK");

    const askBeatsAllow = await evaluateCliPermissions({
      includeCliPermissions: true,
      settingsPath,
      toolName: "run_command",
      targetArg: "npm run test",
      reader: new BoundedReader(),
    });
    expect(askBeatsAllow.decision).toBe("ask");
    expect(askBeatsAllow.matchedRules.map((r) => r.list)).toEqual(["ask", "allow"]);
  });

  it("handles missing and invalid settings.json safely", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "hs-perm-err-"));
    tempDirs.push(dir);

    const missing = await evaluateCliPermissions({
      includeCliPermissions: true,
      settingsPath: path.join(dir, "missing.json"),
      toolName: "run_command",
      targetArg: "git status",
      reader: new BoundedReader(),
    });
    expect(missing.status).toBe("not_found");

    const badPath = path.join(dir, "settings.json");
    await fs.writeFile(badPath, "{invalid-json", "utf8");
    const bad = await evaluateCliPermissions({
      includeCliPermissions: true,
      settingsPath: badPath,
      toolName: "run_command",
      targetArg: "git status",
      reader: new BoundedReader(),
    });
    expect(bad.status).toBe("invalid_json");
    expect(bad.decision).toBe("error");
  });
});
