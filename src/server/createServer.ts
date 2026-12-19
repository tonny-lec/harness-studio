import crypto from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import type { HarnessAdapter, InspectResult } from "../core/adapter.js";
import { BoundedReader } from "../core/boundedReader.js";
import type { ItemContentResponse } from "../core/types.js";

const MAX_POST_BODY_BYTES = 16_384;

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

const SECURITY_HEADERS: Record<string, string> = {
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'",
  "Referrer-Policy": "no-referrer",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
};

export interface HarnessServerOptions {
  adapter: HarnessAdapter;
  repoRoot: string;
  defaultCwd: string;
  globalRoot: string | null;
  defaultIncludeGlobal: boolean;
  staticDir: string;
  port?: number;
  token?: string;
}

export interface HarnessServerInstance {
  server: http.Server;
  token: string;
  start: () => Promise<void>;
  stop: () => Promise<void>;
  getPort: () => number;
  getUrl: (includeTokenFragment?: boolean) => string;
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body, "utf8"),
  });
  res.end(body);
}

function tokensEqual(expected: string, actual: string): boolean {
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(actual, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function parseBoolParam(raw: string | null, fallback: boolean): boolean {
  if (raw === "true" || raw === "1") return true;
  if (raw === "false" || raw === "0") return false;
  return fallback;
}

function isRelativeSafeCwd(rawCwd: string): boolean {
  if (rawCwd === "" || rawCwd === ".") return true;
  if (path.isAbsolute(rawCwd)) return false;
  if (rawCwd.includes("\0")) return false;
  const normalized = path.posix.normalize(rawCwd.replace(/\\/g, "/"));
  if (normalized === "..") return false;
  if (normalized.startsWith("../")) return false;
  return true;
}

function isRecord(val: unknown): val is Record<string, unknown> {
  return val !== null && typeof val === "object" && !Array.isArray(val);
}

async function readJsonBody(
  req: http.IncomingMessage,
): Promise<
  { ok: true; data: Record<string, unknown> } | { ok: false; status: number; error: string }
> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;

    const finish = (
      res:
        | { ok: true; data: Record<string, unknown> }
        | { ok: false; status: number; error: string },
    ) => {
      if (settled) return;
      settled = true;
      resolve(res);
    };

    req.on("data", (chunk: Buffer) => {
      total += chunk.byteLength;
      if (total > MAX_POST_BODY_BYTES) {
        req.destroy();
        finish({ ok: false, status: 413, error: "リクエストボディが大きすぎます。" });
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (total === 0) {
        finish({ ok: true, data: {} });
        return;
      }
      try {
        const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        if (!isRecord(parsed)) {
          finish({ ok: false, status: 400, error: "JSON オブジェクトが必要です。" });
          return;
        }
        finish({ ok: true, data: parsed });
      } catch {
        finish({ ok: false, status: 400, error: "JSON の構文が不正です。" });
      }
    });
    req.on("error", () => {
      finish({ ok: false, status: 400, error: "リクエストの読取に失敗しました。" });
    });
  });
}

function isAllowedHostAndOrigin(req: http.IncomingMessage, port: number): boolean {
  const host = req.headers.host;
  const allowedHosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  if (!host || !allowedHosts.has(host)) {
    return false;
  }

  const origin = req.headers.origin;
  if (origin !== undefined) {
    const allowedOrigins = new Set([`http://127.0.0.1:${port}`, `http://localhost:${port}`]);
    if (!allowedOrigins.has(origin)) {
      return false;
    }
  }

  return true;
}

export function createHarnessServer(options: HarnessServerOptions): HarnessServerInstance {
  const token = options.token ?? crypto.randomBytes(32).toString("hex");
  const cache = new Map<string, InspectResult>();
  let boundPort = options.port ?? 0;

  const inspectKey = (cwd: string, includeGlobal: boolean) => `${includeGlobal ? "G" : "W"}:${cwd}`;

  const runInspect = async (
    cwdRel: string,
    includeGlobal: boolean,
    force: boolean,
  ): Promise<InspectResult> => {
    const normCwd = cwdRel === "" ? "." : cwdRel;
    const key = inspectKey(normCwd, includeGlobal);
    if (!force) {
      const cached = cache.get(key);
      if (cached) return cached;
    }

    const reader = new BoundedReader();
    const targetAbs = path.resolve(options.repoRoot, normCwd);
    const result = await options.adapter.inspect(
      {
        repoRoot: options.repoRoot,
        targetCwd: targetAbs,
        globalRoot: options.globalRoot,
        includeGlobal,
      },
      reader,
    );
    cache.set(key, result);
    return result;
  };

  const serveStatic = async (
    reqPath: string,
    res: http.ServerResponse,
    method: string,
  ): Promise<void> => {
    let realStatic: string;
    try {
      realStatic = await fs.realpath(options.staticDir);
    } catch {
      sendJson(res, 503, {
        error: "UI ビルド出力 (dist/) が見つかりません。npm run build を実行してください。",
      });
      return;
    }

    const cleanPath = reqPath === "/" ? "index.html" : reqPath.replace(/^\/+/, "");
    const candidate = path.resolve(realStatic, cleanPath);
    const rel = path.relative(realStatic, candidate);
    if (rel.startsWith("..") || path.isAbsolute(rel)) {
      sendJson(res, 403, { error: "アクセスが拒否されました。" });
      return;
    }

    let fileToServe = candidate;
    try {
      const st = await fs.stat(fileToServe);
      if (!st.isFile()) {
        fileToServe = path.join(realStatic, "index.html");
      }
    } catch {
      fileToServe = path.join(realStatic, "index.html");
    }

    try {
      const resolvedFile = await fs.realpath(fileToServe);
      const checkRel = path.relative(realStatic, resolvedFile);
      if (checkRel.startsWith("..") || path.isAbsolute(checkRel)) {
        sendJson(res, 403, { error: "アクセスが拒否されました。" });
        return;
      }
      const data = await fs.readFile(resolvedFile);
      const ext = path.extname(resolvedFile);
      const contentType = MIME_TYPES[ext] ?? "application/octet-stream";
      res.writeHead(200, {
        ...SECURITY_HEADERS,
        "Content-Type": contentType,
        "Content-Length": data.byteLength,
      });
      if (method === "HEAD") {
        res.end();
      } else {
        res.end(data);
      }
    } catch {
      sendJson(res, 404, { error: "ファイルが見つかりません。" });
    }
  };

  const server = http.createServer(async (req, res) => {
    const addr = server.address();
    const activePort = addr && typeof addr === "object" ? (addr as AddressInfo).port : boundPort;

    if (!isAllowedHostAndOrigin(req, activePort)) {
      sendJson(res, 403, { error: "許可されていない Host または Origin です。" });
      return;
    }

    const method = req.method ?? "GET";
    const parsedUrl = new URL(req.url ?? "/", `http://127.0.0.1:${activePort}`);
    const pathname = parsedUrl.pathname;

    if (pathname.startsWith("/api/")) {
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith("Bearer ")) {
        sendJson(res, 401, { error: "認証トークンが必要です。" });
        return;
      }
      const supplied = authHeader.slice("Bearer ".length).trim();
      if (!tokensEqual(token, supplied)) {
        sendJson(res, 401, { error: "認証トークンが無効です。" });
        return;
      }

      if (pathname === "/api/snapshot" && method === "GET") {
        const rawCwd = parsedUrl.searchParams.get("cwd") ?? options.defaultCwd;
        if (!isRelativeSafeCwd(rawCwd)) {
          sendJson(res, 400, { error: "無効な cwd パラメータです。" });
          return;
        }
        const includeGlobal = parseBoolParam(
          parsedUrl.searchParams.get("includeGlobal"),
          options.defaultIncludeGlobal,
        );
        try {
          const result = await runInspect(rawCwd, includeGlobal, false);
          sendJson(res, 200, result.snapshot);
        } catch (err) {
          sendJson(res, 400, {
            error: err instanceof Error ? err.message : "スキャンに失敗しました。",
          });
        }
        return;
      }

      if (pathname === "/api/rescan" && method === "POST") {
        const body = await readJsonBody(req);
        if (!body.ok) {
          sendJson(res, body.status, { error: body.error });
          return;
        }
        const rawCwd = typeof body.data.cwd === "string" ? body.data.cwd : options.defaultCwd;
        if (!isRelativeSafeCwd(rawCwd)) {
          sendJson(res, 400, { error: "無効な cwd パラメータです。" });
          return;
        }
        const includeGlobal =
          typeof body.data.includeGlobal === "boolean"
            ? body.data.includeGlobal
            : options.defaultIncludeGlobal;
        try {
          const result = await runInspect(rawCwd, includeGlobal, true);
          sendJson(res, 200, result.snapshot);
        } catch (err) {
          sendJson(res, 400, {
            error: err instanceof Error ? err.message : "再スキャンに失敗しました。",
          });
        }
        return;
      }

      if (pathname === "/api/content" && method === "GET") {
        const itemId = parsedUrl.searchParams.get("id") ?? "";
        const rawCwd = parsedUrl.searchParams.get("cwd") ?? options.defaultCwd;
        if (!itemId || !isRelativeSafeCwd(rawCwd)) {
          sendJson(res, 400, { error: "無効なリクエストパラメータです。" });
          return;
        }
        const includeGlobal = parseBoolParam(
          parsedUrl.searchParams.get("includeGlobal"),
          options.defaultIncludeGlobal,
        );
        try {
          const result = await runInspect(rawCwd, includeGlobal, false);
          const item = result.snapshot.items.find((it) => it.id === itemId);
          const content = result.contentById.get(itemId);
          if (!item || content === undefined) {
            sendJson(res, 404, { error: "対象アイテムの本文が見つかりません。" });
            return;
          }
          const payload: ItemContentResponse = {
            id: item.id,
            displayPath: item.displayPath,
            content,
          };
          sendJson(res, 200, payload);
        } catch (err) {
          sendJson(res, 400, {
            error: err instanceof Error ? err.message : "本文取得に失敗しました。",
          });
        }
        return;
      }

      sendJson(res, 404, { error: "不明な API エンドポイントです。" });
      return;
    }

    if (method !== "GET" && method !== "HEAD") {
      sendJson(res, 405, { error: "許可されていない HTTP メソッドです。" });
      return;
    }

    await serveStatic(pathname, res, method);
  });

  const start = async (): Promise<void> => {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(boundPort, "127.0.0.1", () => {
        server.off("error", reject);
        const addr = server.address();
        if (addr && typeof addr === "object") {
          boundPort = (addr as AddressInfo).port;
        }
        resolve();
      });
    });
  };

  const stop = async (): Promise<void> => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => {
        if (err) reject(err);
        else resolve();
      });
    });
  };

  return {
    server,
    token,
    start,
    stop,
    getPort: () => boundPort,
    getUrl: (includeTokenFragment = false) =>
      includeTokenFragment
        ? `http://127.0.0.1:${boundPort}/#token=${token}`
        : `http://127.0.0.1:${boundPort}/`,
  };
}
