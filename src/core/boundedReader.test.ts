import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { BoundedReader } from "./boundedReader.js";

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

describe("BoundedReader security boundaries", () => {
  it("reads regular files inside repoRoot", async () => {
    const repo = await makeTempDir("hs-repo-");
    const target = path.join(repo, "AGENTS.md");
    await fs.writeFile(target, "# Hello\n", "utf8");

    const reader = new BoundedReader();
    const res = await reader.readFileConfined(target, repo, [repo]);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.content).toBe("# Hello\n");
      expect(res.bytes).toBe(8);
    }
  });

  it("blocks ../ traversal escaping repoRoot", async () => {
    const repo = await makeTempDir("hs-repo-");
    const outside = await makeTempDir("hs-outside-");
    await fs.writeFile(path.join(outside, "secret.md"), "TOP_SECRET", "utf8");

    const reader = new BoundedReader();
    const relEscape = path.relative(repo, path.join(outside, "secret.md"));
    const res = await reader.readFileConfined(relEscape, repo, [repo]);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.reason).toBe("blocked_outside_root");
    }
  });

  it("blocks symlinks pointing outside repoRoot", async () => {
    const repo = await makeTempDir("hs-repo-");
    const outside = await makeTempDir("hs-outside-");
    const outsideFile = path.join(outside, "secret.md");
    await fs.writeFile(outsideFile, "TOP_SECRET", "utf8");

    const linkPath = path.join(repo, "escape-link.md");
    await fs.symlink(outsideFile, linkPath);

    const reader = new BoundedReader();
    const res = await reader.readFileConfined(linkPath, repo, [repo]);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.reason).toBe("symlink_escape");
    }
  });

  it("blocks repo-originated references targeting globalRoot when confined to repoRoot", async () => {
    const repo = await makeTempDir("hs-repo-");
    const globalDir = await makeTempDir("hs-global-");
    const globalFile = path.join(globalDir, "AGENTS.md");
    await fs.writeFile(globalFile, "GLOBAL", "utf8");

    const reader = new BoundedReader({ homeDir: globalDir });
    const res = await reader.readFileConfined(globalFile, repo, [repo]);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.reason).toBe("blocked_outside_root");
    }
  });

  it("rejects files exceeding maxFileBytes", async () => {
    const repo = await makeTempDir("hs-repo-");
    const large = path.join(repo, "big.md");
    await fs.writeFile(large, "a".repeat(2_000), "utf8");

    const reader = new BoundedReader({ limits: { maxFileBytes: 1_000 } });
    const res = await reader.readFileConfined(large, repo, [repo]);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.reason).toBe("too_large");
    }
  });
});
