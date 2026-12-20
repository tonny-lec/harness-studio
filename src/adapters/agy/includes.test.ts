import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { BoundedReader } from "../../core/boundedReader.js";
import { expandRuleIncludes } from "./includes.js";

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

describe("expandRuleIncludes", () => {
  it("preserves text before and after a child include without clobbering regex cursor", async () => {
    const repo = await fs.mkdtemp(path.join(os.tmpdir(), "hs-inc-"));
    tempDirs.push(repo);

    const rootFile = path.join(repo, "root.md");
    const childFile = path.join(repo, "child.md");
    await fs.writeFile(rootFile, "before @[child](./child.md) after", "utf8");
    await fs.writeFile(childFile, "CHILD", "utf8");

    const res = await expandRuleIncludes({
      rootFileRealPath: await fs.realpath(rootFile),
      rootContent: "before @[child](./child.md) after",
      rootDisplayPath: "root.md",
      allowedRoots: [await fs.realpath(repo)],
      repoRoot: await fs.realpath(repo),
      reader: new BoundedReader(),
    });

    expect(res.expandedText).toBe("before CHILD after");
    expect(res.missingCount).toBe(0);
    expect(res.blockedCount).toBe(0);
    expect(res.hasCycle).toBe(false);
    expect(res.segments.filter((s) => s.status === "included")).toHaveLength(2);
  });

  it("expands nested and sibling includes accurately", async () => {
    const repo = await fs.mkdtemp(path.join(os.tmpdir(), "hs-inc-nest-"));
    tempDirs.push(repo);

    const rootFile = path.join(repo, "root.md");
    const aFile = path.join(repo, "a.md");
    const bFile = path.join(repo, "b.md");
    const cFile = path.join(repo, "c.md");
    const rootContent = "start @[a](./a.md) mid @[c](./c.md) end";

    await fs.writeFile(rootFile, rootContent, "utf8");
    await fs.writeFile(aFile, "A1 @[b](./b.md) A2", "utf8");
    await fs.writeFile(bFile, "B", "utf8");
    await fs.writeFile(cFile, "C", "utf8");

    const realRepo = await fs.realpath(repo);
    const res = await expandRuleIncludes({
      rootFileRealPath: await fs.realpath(rootFile),
      rootContent,
      rootDisplayPath: "root.md",
      allowedRoots: [realRepo],
      repoRoot: realRepo,
      reader: new BoundedReader(),
    });

    expect(res.expandedText).toBe("start A1 B A2 mid C end");
    expect(res.missingCount).toBe(0);
    expect(res.blockedCount).toBe(0);
    expect(res.hasCycle).toBe(false);
    expect(res.segments.map((s) => s.label)).toEqual(["root", "a", "b", "c"]);
  });
});
