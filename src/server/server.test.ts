import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { agyAdapter } from "../adapters/agy/inspectAgy.js";
import type { HarnessSnapshot } from "../core/types.js";
import { createHarnessServer, type HarnessServerInstance } from "./createServer.js";

const tempDirs: string[] = [];
const servers: HarnessServerInstance[] = [];

async function setupFixture(opts?: {
  withCliSettings?: boolean;
  defaultCwd?: string;
  defaultIncludeGlobal?: boolean;
  withSubPkg?: boolean;
}) {
  const repo = await fs.mkdtemp(path.join(os.tmpdir(), "hs-srv-repo-"));
  const staticDir = await fs.mkdtemp(path.join(os.tmpdir(), "hs-srv-dist-"));
  const cliDir = await fs.mkdtemp(path.join(os.tmpdir(), "hs-srv-cli-"));
  const evalRoot = await fs.mkdtemp(path.join(os.tmpdir(), "hs-srv-eval-"));
  tempDirs.push(repo, staticDir, cliDir, evalRoot);

  await fs.writeFile(path.join(repo, "AGENTS.md"), "# Test Rules\nHello.\n", "utf8");
  if (opts?.withSubPkg) {
    await fs.mkdir(path.join(repo, "packages", "app"), { recursive: true });
    await fs.writeFile(
      path.join(repo, "packages", "app", "AGENTS.md"),
      "# Sub Rules\nApp.\n",
      "utf8",
    );
  }
  await fs.mkdir(path.join(repo, ".agents"), { recursive: true });
  await fs.writeFile(
    path.join(repo, ".agents", "hooks.json"),
    JSON.stringify({
      "safety-gate": {
        PreToolUse: [
          {
            matcher: "run_command",
            hooks: [{ type: "command", command: "echo SHOULD_NOT_APPEAR", timeout: 10 }],
          },
        ],
      },
    }),
    "utf8",
  );
  await fs.writeFile(
    path.join(repo, ".agents", "mcp_config.json"),
    JSON.stringify({
      mcpServers: {
        "docs-mcp": { url: "https://mcp.example.com/mcp" },
      },
    }),
    "utf8",
  );
  await fs.writeFile(path.join(staticDir, "index.html"), "<!doctype html><h1>ok</h1>", "utf8");

  let cliSettingsPath: string | null = null;
  if (opts?.withCliSettings) {
    cliSettingsPath = path.join(cliDir, "settings.json");
    await fs.writeFile(
      cliSettingsPath,
      JSON.stringify({
        permissions: {
          deny: ["command(rm -rf *)"],
          allow: ["command(git)"],
        },
      }),
      "utf8",
    );
  }

  const srv = createHarnessServer({
    adapter: agyAdapter,
    repoRoot: repo,
    defaultCwd: opts?.defaultCwd ?? ".",
    globalRoot: null,
    cliSettingsPath,
    evalStorageRoot: evalRoot,
    defaultIncludeGlobal: opts?.defaultIncludeGlobal ?? false,
    staticDir,
    port: 0,
  });
  await srv.start();
  servers.push(srv);
  return srv;
}

function rawRequest(options: {
  port: number;
  path: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
}): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port: options.port,
        path: options.path,
        method: options.method ?? "GET",
        headers: options.headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString("utf8"),
          }),
        );
      },
    );
    req.on("error", reject);
    if (options.body !== undefined) {
      req.write(options.body);
    }
    req.end();
  });
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.stop()));
  await Promise.all(tempDirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

describe("createHarnessServer security & API contract", () => {
  it("rejects unauthenticated requests and bad tokens with 401", async () => {
    const srv = await setupFixture();
    const port = srv.getPort();

    const noAuth = await rawRequest({ port, path: "/api/snapshot" });
    expect(noAuth.status).toBe(401);

    const badAuth = await rawRequest({
      port,
      path: "/api/snapshot",
      headers: { Authorization: "Bearer wrong-token" },
    });
    expect(badAuth.status).toBe(401);
  });

  it("rejects foreign Origin and Host headers with 403", async () => {
    const srv = await setupFixture();
    const port = srv.getPort();

    const badOrigin = await rawRequest({
      port,
      path: "/api/snapshot",
      headers: {
        Authorization: `Bearer ${srv.token}`,
        Origin: "https://evil.example",
      },
    });
    expect(badOrigin.status).toBe(403);

    const badHost = await rawRequest({
      port,
      path: "/api/snapshot",
      headers: {
        Host: `evil.example:${port}`,
        Authorization: `Bearer ${srv.token}`,
      },
    });
    expect(badHost.status).toBe(403);
  });

  it("rejects traversal cwd with 400 and unknown content id with 404", async () => {
    const srv = await setupFixture();
    const port = srv.getPort();
    const headers = { Authorization: `Bearer ${srv.token}` };

    const trav = await rawRequest({ port, path: "/api/snapshot?cwd=../../etc", headers });
    expect(trav.status).toBe(400);

    const missing = await rawRequest({ port, path: "/api/content?id=nonexistent", headers });
    expect(missing.status).toBe(404);
  });

  it("serves snapshot, rescan, and item content with strict security headers", async () => {
    const srv = await setupFixture();
    const port = srv.getPort();
    const headers = { Authorization: `Bearer ${srv.token}` };

    const snapRes = await rawRequest({ port, path: "/api/snapshot?cwd=.", headers });
    expect(snapRes.status).toBe(200);
    expect(snapRes.headers["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(snapRes.headers["referrer-policy"]).toBe("no-referrer");
    expect(snapRes.headers["cache-control"]).toBe("no-store");

    const snap = JSON.parse(snapRes.body) as HarnessSnapshot;
    expect(snap.items.length).toBeGreaterThanOrEqual(1);
    const firstId = snap.items[0].id;

    const contentRes = await rawRequest({
      port,
      path: `/api/content?id=${encodeURIComponent(firstId)}&cwd=.`,
      headers,
    });
    expect(contentRes.status).toBe(200);
    expect(contentRes.body).toContain("# Test Rules");

    const rescanRes = await rawRequest({
      port,
      path: "/api/rescan",
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
    });
    expect(rescanRes.status).toBe(200);
  });

  it("supports Phase 2 simulate endpoints with stale snapshot, opt-in permissions, 413, and 415 guards", async () => {
    const srv = await setupFixture({ withCliSettings: true });
    const port = srv.getPort();
    const jsonHeaders = {
      Authorization: `Bearer ${srv.token}`,
      "Content-Type": "application/json",
    };

    const snapRes = await rawRequest({
      port,
      path: "/api/snapshot?cwd=.",
      headers: { Authorization: `Bearer ${srv.token}` },
    });
    const snap = JSON.parse(snapRes.body) as HarnessSnapshot;
    expect(snap.snapshotId).toMatch(/^snap_/);

    const unauth = await rawRequest({
      port,
      path: "/api/simulate/hooks",
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        snapshotId: snap.snapshotId,
        event: "PreToolUse",
        toolName: "run_command",
      }),
    });
    expect(unauth.status).toBe(401);

    const stale = await rawRequest({
      port,
      path: "/api/simulate/hooks",
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({
        snapshotId: "snap_stale",
        event: "PreToolUse",
        toolName: "run_command",
      }),
    });
    expect(stale.status).toBe(409);

    const badCt = await rawRequest({
      port,
      path: "/api/simulate/hooks",
      method: "POST",
      headers: { Authorization: `Bearer ${srv.token}`, "Content-Type": "text/plain" },
      body: "{}",
    });
    expect(badCt.status).toBe(415);

    const compressed = await rawRequest({
      port,
      path: "/api/simulate/hooks",
      method: "POST",
      headers: { ...jsonHeaders, "Content-Encoding": "gzip" },
      body: "{}",
    });
    expect(compressed.status).toBe(415);

    const bigPayload = JSON.stringify({ pad: "x".repeat(20_000) });
    const tooLarge = await rawRequest({
      port,
      path: "/api/simulate/hooks",
      method: "POST",
      headers: jsonHeaders,
      body: bigPayload,
    });
    expect(tooLarge.status).toBe(413);
    expect(JSON.parse(tooLarge.body).error).toBeTruthy();

    const dryDefault = await rawRequest({
      port,
      path: "/api/simulate/hooks",
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({
        snapshotId: snap.snapshotId,
        event: "PreToolUse",
        toolName: "run_command",
      }),
    });
    expect(dryDefault.status).toBe(200);
    expect(dryDefault.body).not.toContain("SHOULD_NOT_APPEAR");
    const dryDefaultJson = JSON.parse(dryDefault.body);
    expect(dryDefaultJson.matchedCount).toBe(1);
    expect(dryDefaultJson.cliPermissions.status).toBe("not_evaluated");

    const dryOptIn = await rawRequest({
      port,
      path: "/api/simulate/hooks",
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({
        snapshotId: snap.snapshotId,
        event: "PreToolUse",
        toolName: "run_command",
        includeCliPermissions: true,
        targetArg: "rm -rf dist",
      }),
    });
    expect(dryOptIn.status).toBe(200);
    expect(JSON.parse(dryOptIn.body).cliPermissions.decision).toBe("deny");

    const contractRes = await rawRequest({
      port,
      path: "/api/simulate/hook-contract",
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({
        event: "PreInvocation",
        stdoutText: JSON.stringify({ additionalContext: "oops" }),
      }),
    });
    expect(contractRes.status).toBe(200);
    expect(JSON.parse(contractRes.body).valid).toBe(false);

    const mcpItem = snap.items.find((it) => it.category === "mcp");
    expect(mcpItem).toBeDefined();
    const mcpRes = await rawRequest({
      port,
      path: "/api/simulate/mcp-tax",
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({
        snapshotId: snap.snapshotId,
        serverItemId: mcpItem?.id,
        toolsList: {
          tools: [
            {
              name: "search_docs",
              description: "Search docs.",
              inputSchema: { type: "object", properties: { q: { type: "string" } } },
            },
          ],
        },
        excludedToolNames: ["search_docs"],
      }),
    });
    expect(mcpRes.status).toBe(200);
    const mcpJson = JSON.parse(mcpRes.body);
    expect(mcpJson.tokenizer).toBe("bpe-o200k_base");
    expect(mcpJson.deltaEagerTokens).toBeGreaterThan(0);
  });

  it("supports Phase 3 eval endpoints with CAS revision, manifest pinning, and cross-site guard", async () => {
    const srv = await setupFixture();
    const port = srv.getPort();
    const authHeaders = { Authorization: `Bearer ${srv.token}` };
    const jsonHeaders = { ...authHeaders, "Content-Type": "application/json" };

    const snapRes = await rawRequest({ port, path: "/api/snapshot?cwd=.", headers: authHeaders });
    const snap = JSON.parse(snapRes.body) as HarnessSnapshot;
    expect(snap.manifest.manifestHash).toMatch(/^[0-9a-f]{16}$/);

    const suite0 = await rawRequest({ port, path: "/api/eval/suite", headers: authHeaders });
    expect(suite0.status).toBe(200);
    expect(JSON.parse(suite0.body).suite.revision).toBe(0);

    const crossSite = await rawRequest({
      port,
      path: "/api/eval/variants/pin",
      method: "POST",
      headers: { ...jsonHeaders, "Sec-Fetch-Site": "cross-site" },
      body: JSON.stringify({ expectedRevision: 0, slot: "A", snapshotId: snap.snapshotId }),
    });
    expect(crossSite.status).toBe(403);

    const pinRes = await rawRequest({
      port,
      path: "/api/eval/variants/pin",
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({ expectedRevision: 0, slot: "A", snapshotId: snap.snapshotId }),
    });
    expect(pinRes.status).toBe(200);
    expect(JSON.parse(pinRes.body).suite.revision).toBe(1);

    const importRes = await rawRequest({
      port,
      path: "/api/eval/runs/import",
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({
        expectedRevision: 1,
        caseId: "case-01",
        variant: "A",
        bindingState: "manually_attested",
        manifestHash: snap.manifest.manifestHash,
        telemetry: {
          transcriptSha256: "c".repeat(64),
          fileName: "c1.jsonl",
          byteSize: 200,
          totalLines: 2,
          malformedLines: 0,
          skippedOversizedLines: 0,
          truncatedStepCount: 0,
          models: ["gemini-4-neon-high"],
          inputTokens: 100,
          cacheReadTokens: 20,
          outputTokens: 10,
          toolCallCount: 1,
          nonZeroExitCount: 0,
          observedElapsedMs: 1000,
          steps: [],
        },
      }),
    });
    expect(importRes.status).toBe(200);
    const { runId, suite: s2 } = JSON.parse(importRes.body);
    expect(s2.revision).toBe(2);

    const conflict = await rawRequest({
      port,
      path: `/api/eval/runs/${runId}`,
      method: "PATCH",
      headers: jsonHeaders,
      body: JSON.stringify({ expectedRevision: 1, outcome: "pass" }),
    });
    expect(conflict.status).toBe(409);

    const patchRes = await rawRequest({
      port,
      path: `/api/eval/runs/${runId}`,
      method: "PATCH",
      headers: jsonHeaders,
      body: JSON.stringify({ expectedRevision: 2, outcome: "fail", failureTags: ["rule_ignored"] }),
    });
    expect(patchRes.status).toBe(200);
    expect(JSON.parse(patchRes.body).suite.revision).toBe(3);

    const rubricRes = await rawRequest({
      port,
      path: "/api/eval/rubrics",
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({
        expectedRevision: 3,
        criteria: [{ title: "rule_ignored を再発させない", promotedFromTag: "rule_ignored" }],
      }),
    });
    expect(rubricRes.status).toBe(200);
    expect(JSON.parse(rubricRes.body).suite.rubricVersions).toHaveLength(1);

    const delRes = await rawRequest({
      port,
      path: `/api/eval/runs/${runId}`,
      method: "DELETE",
      headers: {
        ...jsonHeaders,
        "Content-Length": String(Buffer.byteLength(JSON.stringify({ expectedRevision: 4 }))),
      },
      body: JSON.stringify({ expectedRevision: 4 }),
    });
    expect(delRes.status, delRes.body).toBe(200);
    expect(JSON.parse(delRes.body).suite.runs).toHaveLength(0);
  });

  it("honors server defaultCwd and defaultIncludeGlobal when GET /api/snapshot has no query params", async () => {
    const srv = await setupFixture({
      withSubPkg: true,
      defaultCwd: "packages/app",
      defaultIncludeGlobal: false,
    });
    const port = srv.getPort();
    const res = await rawRequest({
      port,
      path: "/api/snapshot",
      headers: { Authorization: `Bearer ${srv.token}` },
    });
    expect(res.status).toBe(200);
    const snap = JSON.parse(res.body) as HarnessSnapshot;
    expect(snap.targetCwd).toBe("packages/app");
    expect(snap.includeGlobal).toBe(false);
  });
});
