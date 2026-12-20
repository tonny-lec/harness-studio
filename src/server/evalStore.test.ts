import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { EvalStore, RevisionConflictError, sanitizeTelemetry } from "./evalStore.js";

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

const SAMPLE_TELEMETRY = {
  transcriptSha256: "b".repeat(64),
  fileName: "run.jsonl",
  byteSize: 120,
  totalLines: 1,
  malformedLines: 0,
  skippedOversizedLines: 0,
  truncatedStepCount: 0,
  models: ["gemini-4-neon-high"],
  inputTokens: 500,
  cacheReadTokens: 100,
  outputTokens: 50,
  toolCallCount: 1,
  nonZeroExitCount: 0,
  observedElapsedMs: 1000,
  steps: [
    {
      lineNumber: 1,
      stepIndex: 0,
      source: "USER_EXPLICIT",
      type: "USER_INPUT",
      status: "DONE",
      createdAt: "2026-12-20T00:00:00Z",
      model: null,
      inputTokens: null,
      cacheReadTokens: null,
      outputTokens: null,
      toolNames: [],
      exitCode: null,
      truncatedFields: [],
      content: "RAW_SHOULD_BE_STRIPPED",
      thinking: "THINK_SHOULD_BE_STRIPPED",
      args: { cmd: "SECRET_ARG" },
      output: "SECRET_OUTPUT",
    },
  ],
};

describe("EvalStore", () => {
  it("strips raw fields, persists atomically with private modes, and enforces CAS revision", async () => {
    const repo = await fs.mkdtemp(path.join(os.tmpdir(), "hs-es-repo-"));
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "hs-es-root-"));
    tempDirs.push(repo, root);

    const store = new EvalStore({ repoRoot: repo, evalStorageRoot: root });
    const initial = await store.readSuite();
    expect(initial.revision).toBe(0);

    const sanitized = sanitizeTelemetry(SAMPLE_TELEMETRY);
    expect(JSON.stringify(sanitized)).not.toContain("RAW_SHOULD_BE_STRIPPED");
    expect(JSON.stringify(sanitized)).not.toContain("THINK_SHOULD_BE_STRIPPED");
    expect(JSON.stringify(sanitized)).not.toContain("SECRET_ARG");
    expect(JSON.stringify(sanitized)).not.toContain("SECRET_OUTPUT");

    const imported = await store.importRun({
      expectedRevision: 0,
      caseId: "case-01",
      variant: "A",
      bindingState: "manually_attested",
      manifestHash: null,
      telemetry: sanitized,
    });
    expect(imported.deduplicated).toBe(false);
    expect(imported.suite.revision).toBe(1);

    const dup = await store.importRun({
      expectedRevision: 1,
      caseId: "case-01",
      variant: "A",
      bindingState: "manually_attested",
      manifestHash: null,
      telemetry: sanitized,
    });
    expect(dup.deduplicated).toBe(true);
    expect(dup.runId).toBe(imported.runId);

    await expect(
      store.updateRun({
        expectedRevision: 0,
        runId: imported.runId,
        patch: { outcome: "pass" },
      }),
    ).rejects.toThrow(RevisionConflictError);

    const repoDir = path.join(root, imported.suite.repoHash);
    const statDir = await fs.stat(repoDir);
    const statFile = await fs.stat(path.join(repoDir, "suite.json"));
    if (process.platform !== "win32") {
      expect(statDir.mode & 0o777).toBe(0o700);
      expect(statFile.mode & 0o777).toBe(0o600);
    }
  });

  it("rejects symlinked storage root", async () => {
    const repo = await fs.mkdtemp(path.join(os.tmpdir(), "hs-es-repo-"));
    const realTarget = await fs.mkdtemp(path.join(os.tmpdir(), "hs-es-real-"));
    const symParent = await fs.mkdtemp(path.join(os.tmpdir(), "hs-es-sym-"));
    const symRoot = path.join(symParent, "evals-link");
    await fs.symlink(realTarget, symRoot);
    tempDirs.push(repo, realTarget, symParent);

    const store = new EvalStore({ repoRoot: repo, evalStorageRoot: symRoot });
    await expect(store.readSuite()).rejects.toThrow(/シンボリックリンク/);
  });

  it("succeeds directly under temp dir and still rejects symlinked repoDir or suite.json", async () => {
    const repo = await fs.mkdtemp(path.join(os.tmpdir(), "hs-es-repo-"));
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "hs-es-direct-"));
    const externalTarget = await fs.mkdtemp(path.join(os.tmpdir(), "hs-es-ext-"));
    tempDirs.push(repo, root, externalTarget);

    const store = new EvalStore({ repoRoot: repo, evalStorageRoot: root });
    const initial = await store.readSuite();
    expect(initial.revision).toBe(0);

    const repoDir = path.join(root, initial.repoHash);
    await fs.symlink(externalTarget, repoDir);
    await expect(store.readSuite()).rejects.toThrow(/シンボリックリンク/);

    await fs.unlink(repoDir);
    await fs.mkdir(repoDir, { mode: 0o700 });
    const externalSuite = path.join(externalTarget, "suite.json");
    await fs.writeFile(externalSuite, "{}", "utf8");
    await fs.symlink(externalSuite, path.join(repoDir, "suite.json"));
    await expect(store.readSuite()).rejects.toThrow(/シンボリックリンク/);
  });
});
