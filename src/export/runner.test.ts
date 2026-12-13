import { packDigest, parseRunReport, summarize } from "./runReport";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { makeLoopBlock, makeStep, makeStepBlock, makeWorkflow } from "../test/fixtures";
import type { Workflow } from "../types/workflow";
import { buildCodexRunnerPack, maxRunnerTurns } from "./exportCodexRunnerPack";

// Only replace the SDK boundary. The exported CLI, manifest, prompt files,
// process status, streaming protocol and on-disk artifacts are real.
const fakeSdk = `
import fs from "node:fs";
const replies = JSON.parse(fs.readFileSync("replies.json", "utf8"));
function next(prompt, options = {}) {
  fs.appendFileSync("calls.jsonl", JSON.stringify({
    prompt, structured: !!options.outputSchema, timeout: options.signal instanceof AbortSignal,
  }) + "\\n");
  if (!replies.length) throw Error("Unexpected turn");
  return replies.shift();
}
export class Codex {
  startThread(options) {
    fs.appendFileSync("threads.jsonl", JSON.stringify(options)+"\\n");
    return {
      async run(prompt, options) {
        const { text, items = [] } = next(prompt, options);
        return { finalResponse: text, items };
      },
      async runStreamed(prompt, options) {
        const { text, items = [], end = "turn.completed" } = next(prompt, options);
        async function* events() {
          for (const item of items) yield { type: "item.completed", item };
          yield { type: "item.completed", item: { type: "agent_message", text } };
          if (end) yield { type: end, usage: { input_tokens: 120, output_tokens: 40 } };
        }
        return { events: events() };
      },
    };
  }
}
`;

const scratch: string[] = [];
afterEach(() => {
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true });
});

type Reply = { text: string; items?: object[]; end?: string };
function run(workflow: Workflow, replies: Reply[], task: string | string[] = "fix the parser") {
  const cwd = mkdtempSync(path.join(tmpdir(), "studio-run-"));
  scratch.push(cwd);
  const put = (name: string, content: string) => {
    const file = path.join(cwd, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, content);
  };
  for (const file of buildCodexRunnerPack(workflow).files) put(file.path, file.content);
  put(
    "node_modules/@openai/codex-sdk/package.json",
    JSON.stringify({ type: "module", exports: "./index.js" }),
  );
  put("node_modules/@openai/codex-sdk/index.js", fakeSdk);
  put("replies.json", JSON.stringify(replies));
  put("calls.jsonl", "");
  const result = spawnSync(
    process.execPath,
    ["run.mjs", ...(Array.isArray(task) ? task : [task])],
    {
      cwd,
      encoding: "utf8",
      timeout: 5000,
    },
  );
  if (result.error) throw result.error;
  const calls = readFileSync(path.join(cwd, "calls.jsonl"), "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line): { prompt: string; structured: boolean; timeout: boolean } => JSON.parse(line));
  const root = path.join(cwd, "runs");
  const read = (file: string) => readFileSync(path.join(root, readdirSync(root)[0], file), "utf8");
  return { cwd, status: result.status, calls, read, stdout: result.stdout, stderr: result.stderr };
}

const verdict = (pass: boolean) => ({
  text: JSON.stringify({
    pass,
    reasons: [pass ? "tested" : "bad output"],
    fixInstructions: pass ? "" : "repair parser",
  }),
});
const work = { text: "proposed change" };
const standalone = makeWorkflow({
  blocks: [makeStepBlock({ kind: "gate" }), makeStepBlock({ id: "after" })],
});
const loop = makeWorkflow({
  blocks: [makeLoopBlock({ maxIterations: 2 }), makeStepBlock({ id: "after" })],
});

describe("generated Codex Runner", () => {
  it("shows the actual maximum including implicit judges and standalone work", () => {
    const workflow = makeWorkflow({
      blocks: [
        makeStepBlock({ id: "start" }),
        makeLoopBlock({ maxIterations: 2 }),
        makeLoopBlock({ id: "implicit", steps: [makeStep({ id: "work" })], maxIterations: 2 }),
      ],
    });
    const result = run(workflow, [
      work,
      work,
      verdict(false),
      work,
      verdict(true),
      work,
      verdict(false),
      work,
      verdict(true),
    ]);
    expect(result.status, result.stderr).toBe(0);
    expect(result.calls).toHaveLength(9);
    expect(maxRunnerTurns(workflow)).toBe(result.calls.length);
    expect(maxRunnerTurns(standalone)).toBe(2);
  });

  it("runs the following step after a successful standalone gate", () => {
    const result = run(standalone, [verdict(true), work]);
    expect(result.status, result.stderr).toBe(0);
    expect(result.calls).toHaveLength(2);
  });

  it("signals a standalone failure to callers and never starts downstream work", () => {
    const result = run(standalone, [verdict(false), work]);
    expect(result.calls).toHaveLength(1);
    expect(result.status).toBe(1);
  });

  it("stops on exhaustion and retains each attempt", () => {
    const result = run(loop, [work, verdict(false), work, verdict(false), work]);
    expect(result.calls).toHaveLength(4);
    expect(result.status).toBe(1);
    expect(result.read("run-summary.md")).toContain("UNRESOLVED");
    expect(result.read("02-verify.iter1.md")).toContain("FAIL");
    expect(result.read("02-verify.iter2.md")).toContain("FAIL");
  });

  it("includes the exit condition, reuses feedback, then proceeds on a real pass", () => {
    const result = run(loop, [work, verdict(false), work, verdict(true), work]);
    expect(result.status, result.stderr).toBe(0);
    expect(result.calls).toHaveLength(5);
    expect(result.calls[1].prompt).toContain("テストがすべて成功している");
    expect(result.calls[2].prompt).toContain("repair parser");
    expect(result.calls.every((call) => call.timeout)).toBe(true);
  });

  it("never lets a later gate overwrite an earlier failure", () => {
    const workflow = makeWorkflow({
      blocks: [
        makeLoopBlock({
          maxIterations: 1,
          steps: [makeStep({ id: "g1", kind: "gate" }), makeStep({ id: "g2", kind: "gate" })],
        }),
      ],
    });
    const result = run(workflow, [verdict(false), verdict(true)]);
    expect(result.calls).toHaveLength(1);
    expect(result.status).toBe(1);
  });

  it.each([
    '{"pass":"false","reasons":[],"fixInstructions":""}',
    '{"pass":true}',
    "null",
    "nonsense",
  ])("never accepts a malformed verdict %s", (text) => {
    const result = run(standalone, [{ text }, work]);
    expect(result.status).toBe(1);
    expect(result.calls).toHaveLength(1);
  });

  it("persists the implicit judge decision and does not reuse prior attempts as current evidence", () => {
    const workflow = makeWorkflow({ blocks: [makeLoopBlock({ steps: [makeStep()] })] });
    const result = run(workflow, [{ text: "stale" }, verdict(false), work, verdict(true)]);
    expect(result.status, result.stderr).toBe(0);
    expect(result.calls[2].prompt).not.toContain("stale");
    expect(result.read("judge-1.iter1.md")).toContain("FAIL");
    expect(result.read("judge-1.iter2.md")).toContain("PASS");
  });

  it("bounds total handoff size while preserving complete artifacts and literal task tokens", () => {
    const workflow = makeWorkflow({
      blocks: [1, 2, 3].map((n) => makeStepBlock({ id: String(n), name: "step" })),
    });
    const long = { text: "A".repeat(65000) };
    const task = "literal $& {{UPSTREAM}}";
    const result = run(workflow, [long, long, work], task);
    expect(result.status, result.stderr).toBe(0);
    expect(result.calls[2].prompt.length).toBeLessThan(16000);
    expect(result.calls[2].prompt).toContain(task);
    expect(result.read("01-step.md")).toEqual(long.text);
  });

  it.each([
    { text: "partial", end: "" },
    { text: "", end: "turn.completed" },
    { text: "partial", end: "turn.failed" },
  ])("aborts on missing completion, empty output or SDK failure", (reply) => {
    const result = run(makeWorkflow({ blocks: [makeStepBlock()] }), [reply]);
    expect(result.status).toBe(1);
    expect(result.read("run-summary.md")).toContain("ERROR");
  });
});

describe("observed command evidence", () => {
  const flow = makeWorkflow({
    blocks: [makeStepBlock({ kind: "gate", verifyCommand: "npm test" })],
  });
  const ok = { type: "command_execution", command: "npm test", status: "completed", exit_code: 0 };
  const failed = { ...ok, exit_code: 1, status: "failed" };
  it.each([
    { items: [], evidence: "missing" },
    { items: [{ ...ok, command: "echo npm test" }], evidence: "missing" },
    { items: [{ ...ok, command: "/bin/zsh -lc 'npm test || true'" }], evidence: "missing" },
    { items: [ok, failed], evidence: "failed" },
    { items: [ok, { type: "file_change", changes: [] }], evidence: "stale" },
    { items: [{ ...ok, exit_code: undefined }], evidence: "failed" },
  ])("overrides a model PASS when evidence is $evidence", ({ items, evidence }) => {
    const result = run(flow, [{ ...verdict(true), items }]);
    expect(result.status).toBe(1);
    expect(JSON.parse(result.read("run-report.json"))).toMatchObject({
      status: "FAILED",
      turns: [{ evidence, status: "FAIL" }],
    });
  });
  it.each(["npm test", "/bin/zsh -lc 'npm test'", 'bash -c "npm test"'])(
    "accepts an observed successful %s",
    (command) => {
      const result = run(
        flow,
        [{ ...verdict(true), items: [failed, { ...ok, command }] }],
        "private task",
      );
      expect(result.status, result.stderr).toBe(0);
      const raw = result.read("run-report.json");
      expect(JSON.parse(raw)).toMatchObject({
        status: "COMPLETED",
        turns: [
          {
            kind: "gate",
            evidence: "passed",
            status: "PASS",
            inputTokens: 120,
            outputTokens: 40,
          },
        ],
      });
      for (const secret of ["private task", "npm test", "tested"]) {
        expect(raw).not.toContain(secret);
        expect(result.stdout).not.toContain(secret);
      }
    },
  );
  it("does not promote a model FAIL for a successful command", () => {
    expect(run(flow, [{ ...verdict(false), items: [ok] }]).status).toBe(1);
  });
});

describe("run report round trip", () => {
  it("matches the exact exported prompts and distinguishes a changed prompt", async () => {
    const result = run(loop, [work, verdict(false), work, verdict(true), work]);
    const report = parseRunReport(result.read("run-report.json"));
    if (!report) throw Error("invalid runner output");
    expect(report.packDigest).toBe(await packDigest(loop));
    expect(report.packDigest).not.toBe(await packDigest({ ...loop, context: "updated" }));
    expect(summarize(report)).toMatchObject({ retries: 1, failures: 1, tokens: 800 });
    expect(report.turns.map((turn) => [turn.unit, turn.step, turn.attempt])).toEqual([
      [1, 1, 1],
      [1, 2, 1],
      [1, 1, 2],
      [1, 2, 2],
      [2, 1, 1],
    ]);
  });
  it("keeps failed turns and treats absent token counts as unknown", () => {
    const result = run(loop, [{ ...work, end: "turn.failed" }]);
    const report = parseRunReport(result.read("run-report.json"));
    expect(report?.status).toBe("ERROR");
    expect(report && summarize(report).tokens).toBeNull();
  });
  it("rejects malformed, contradictory and foreign reports", () => {
    const result = run(standalone, [verdict(false)]);
    const raw = JSON.parse(result.read("run-report.json"));
    expect(parseRunReport(JSON.stringify(raw))).not.toBeNull();
    for (const patch of [
      { status: "COMPLETED" },
      { formatVersion: 2 },
      { packDigest: "x" },
      { turns: [] },
      { turns: [null] },
      { turns: [{ ...raw.turns[0], attempt: 0 }] },
      { turns: [{ ...raw.turns[0], durationMs: -1 }] },
      { turns: [{ ...raw.turns[0], kind: "unknown" }] },
      { turns: [{ ...raw.turns[0], modelPass: true }] },
      { turns: [{ ...raw.turns[0], error: "sdk" }] },
    ]) {
      expect(parseRunReport(JSON.stringify({ ...raw, ...patch }))).toBeNull();
    }
    expect(parseRunReport("invalid")).toBeNull();
  });
});

describe("generated pack boundaries", () => {
  it("rejects invalid targeting options before starting any work", () => {
    const workflow = makeWorkflow({ blocks: [makeStepBlock()] });
    for (const args of [
      ["--dr", ".", "work"],
      ["--dir", ".", "--dir", ".", "work"],
      ["--dir", "", "work"],
      ["--dir", "missing", "work"],
      ["work", "--dir"],
    ]) {
      const result = run(workflow, [work], args);
      expect(result.calls, args.join(" ")).toHaveLength(0);
      expect(result.status).toBe(1);
    }
  });

  it("uses the requested directory and allows literal task text after --", () => {
    const workflow = makeWorkflow({ blocks: [makeStepBlock()] });
    const result = run(workflow, [work], ["--dir", "prompts", "--", "--dir", "is text"]);
    expect(result.status, result.stderr).toBe(0);
    expect(result.calls[0].prompt).toContain("--dir is text");
    const thread = JSON.parse(readFileSync(path.join(result.cwd, "threads.jsonl"), "utf8"));
    expect(realpathSync(thread.workingDirectory)).toBe(
      realpathSync(path.join(result.cwd, "prompts")),
    );
  });

  it("validates every step before a model call", () => {
    for (const block of [
      makeLoopBlock({ steps: [makeStep()], exitCondition: " " }),
      makeLoopBlock({ maxIterations: 11 }),
      makeLoopBlock({ steps: [makeStep({ kind: "gate" }), makeStep({ id: "editor" })] }),
      makeStepBlock({ kind: "gate", verifyCommand: "npm test && true" }),
    ]) {
      const result = run(makeWorkflow({ blocks: [makeStepBlock({ id: "first" }), block] }), [
        work,
        verdict(true),
      ]);
      expect(result.status).toBe(1);
      expect(result.calls).toHaveLength(0);
    }
  });

  it("accepts the SDK's shell representation of a single word", () => {
    const workflow = makeWorkflow({
      blocks: [makeStepBlock({ kind: "gate", verifyCommand: "pytest" })],
    });
    const result = run(workflow, [
      {
        ...verdict(true),
        items: [
          {
            type: "command_execution",
            command: "/bin/bash -lc pytest",
            exit_code: 0,
            status: "completed",
          },
        ],
      },
    ]);
    expect(result.status).toBe(0);
  });

  it("never carries successful command evidence across attempts", () => {
    const gate = makeStep({ kind: "gate", verifyCommand: "npm test" });
    const result = run(
      makeWorkflow({ blocks: [makeLoopBlock({ steps: [gate], maxIterations: 2 })] }),
      [
        {
          ...verdict(false),
          items: [
            { type: "command_execution", command: "npm test", exit_code: 0, status: "completed" },
          ],
        },
        verdict(true),
      ],
    );
    expect(result.status).toBe(1);
    expect(
      parseRunReport(result.read("run-report.json"))?.turns.map((turn) => turn.evidence),
    ).toEqual(["passed", "missing"]);
  });

  it("allows literal examples of the runtime markers in authored text", () => {
    const workflow = makeWorkflow({
      blocks: [makeStepBlock({ instruction: "Explain {{TASK}} and {{UPSTREAM}}." })],
    });
    const result = run(workflow, [work]);
    expect(result.status, result.stderr).toBe(0);
    expect(result.calls[0].prompt).toContain("Explain {{TASK}} and {{UPSTREAM}}.");
  });
});

describe("post-run review", () => {
  function review(args: string[]) {
    const result = run(standalone, [verdict(false)]);
    const write = (file: string, replies: unknown) =>
      writeFileSync(path.join(result.cwd, file), JSON.stringify(replies));
    write("replies.json", [{ text: "check on a second case" }]);
    const child = spawnSync(process.execPath, ["improve.mjs", ...args], {
      cwd: result.cwd,
      encoding: "utf8",
      timeout: 5000,
    });
    const records = (file: string) =>
      readFileSync(path.join(result.cwd, file), "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
    return { ...result, child, threads: records("threads.jsonl"), prompts: records("calls.jsonl") };
  }
  it("defaults to a read-only proposal using the report and bounded turns", () => {
    const { child, threads, prompts, read } = review([]);
    expect(child.status, child.stderr).toBe(0);
    expect(threads[1].sandboxMode).toBe("read-only");
    expect(prompts[1].timeout).toBe(true);
    expect(prompts[1].prompt).toContain("run-report.json");
    expect(prompts[1].prompt).toContain("held-out");
    expect(read("improvement-report.md")).toBe("check on a second case");
  });
  it("retains explicit apply mode", () => {
    const { child, threads } = review(["--apply"]);
    expect(child.status, child.stderr).toBe(0);
    expect(threads[1].sandboxMode).toBe("workspace-write");
  });
  it.each([["--run"], ["--run", "."], ["--typo"]])(
    "does not review invalid inputs (%s)",
    (...args) => {
      const { child, threads } = review(args);
      expect(child.status).toBe(1);
      expect(threads).toHaveLength(1);
    },
  );
});

it("distinguishes an invalid decision from missing output and stream errors without exposing raw text", () => {
  for (const [reply, reason] of [
    [{ text: "not a valid response" }, "invalid-verdict"],
    [{ text: "partial", end: "" }, "incomplete"],
    [{ text: "partial", end: "turn.failed" }, "sdk"],
  ] as const) {
    const result = run(standalone, [reply]);
    const raw = result.read("run-report.json");
    expect(raw).not.toContain(reply.text);
    expect(parseRunReport(raw)?.turns[0]).toMatchObject({ status: "ERROR", error: reason });
  }
});

it("rejects a report claiming downstream work after a failed gate or interrupted turn", () => {
  const result = run(standalone, [verdict(true), work]);
  const report = JSON.parse(result.read("run-report.json"));
  for (const status of ["FAIL", "ERROR"]) {
    report.turns[0].status = status;
    expect(parseRunReport(JSON.stringify(report))).toBeNull();
  }
});

it("preserves the model decision separately when observed evidence contradicts it", () => {
  const flow = makeWorkflow({
    blocks: [makeStepBlock({ kind: "gate", verifyCommand: "npm test" })],
  });
  const result = run(flow, [verdict(true)]);
  expect(parseRunReport(result.read("run-report.json"))?.turns[0]).toMatchObject({
    modelPass: true,
    evidence: "missing",
    status: "FAIL",
  });
});

it("honors shared constraints in an implicit judge", () => {
  const workflow = makeWorkflow({
    context: "Only check the Linux build.",
    blocks: [makeLoopBlock({ steps: [makeStep()] })],
  });
  const result = run(workflow, [work, verdict(true)]);
  expect(result.calls[1].prompt).toContain(workflow.context);
});

it("lets a failed implicit judge retry and records the second attempt as unresolved", () => {
  const workflow = makeWorkflow({
    blocks: [makeLoopBlock({ maxIterations: 2, steps: [makeStep()] })],
  });
  const result = run(workflow, [work, verdict(false), work, verdict(false)]);
  const report = parseRunReport(result.read("run-report.json"));
  expect(report?.status).toBe("UNRESOLVED");
  expect(report?.turns.map((t) => t.kind)).toEqual(["generate", "judge", "generate", "judge"]);
});
