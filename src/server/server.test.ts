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

async function setupFixture() {
  const repo = await fs.mkdtemp(path.join(os.tmpdir(), "hs-srv-repo-"));
  const staticDir = await fs.mkdtemp(path.join(os.tmpdir(), "hs-srv-dist-"));
  tempDirs.push(repo, staticDir);

  await fs.writeFile(path.join(repo, "AGENTS.md"), "# Test Rules\nHello.\n", "utf8");
  await fs.writeFile(path.join(staticDir, "index.html"), "<!doctype html><h1>ok</h1>", "utf8");

  const srv = createHarnessServer({
    adapter: agyAdapter,
    repoRoot: repo,
    defaultCwd: ".",
    globalRoot: null,
    defaultIncludeGlobal: false,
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
});
