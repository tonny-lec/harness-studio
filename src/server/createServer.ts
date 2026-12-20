import crypto from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { AGY_HOOK_EVENT_SET, AGY_MATCHER_EVENTS } from "../adapters/agy/constants.js";
import { evaluateCliPermissions } from "../adapters/agy/permissions.js";
import { simulateHooksDryRun, validateHookContract } from "../adapters/agy/simulateHooks.js";
import { simulateMcpSchemaCost } from "../adapters/agy/simulateMcpTax.js";
import type { HarnessAdapter, InspectResult } from "../core/adapter.js";
import { BoundedReader } from "../core/boundedReader.js";
import type { AgyHookEvent, ItemContentResponse } from "../core/types.js";
import {
  EvalNotFoundError,
  EvalStore,
  EvalValidationError,
  RevisionConflictError,
  sanitizeAnchors,
  sanitizeBindingState,
  sanitizeCriteriaInput,
  sanitizeOutcome,
  sanitizeTags,
  sanitizeTelemetry,
  sanitizeVariant,
} from "./evalStore.js";

const MAX_POST_BODY_BYTES = 16_384;
const MAX_CONTRACT_BODY_BYTES = 65_536;
const MAX_EVAL_IMPORT_BODY_BYTES = 262_144;
const MAX_MCP_BODY_BYTES = 1_048_576;
const MAX_CACHED_SNAPSHOTS = 20;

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
  cliSettingsPath?: string | null;
  evalStorageRoot?: string;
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

function sendJson(
  res: http.ServerResponse,
  status: number,
  payload: unknown,
  closeAfter = false,
): void {
  const body = JSON.stringify(payload);
  const headers: http.OutgoingHttpHeaders = {
    ...SECURITY_HEADERS,
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body, "utf8"),
  };
  if (closeAfter) {
    headers.Connection = "close";
  }
  res.writeHead(status, headers);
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
  maxBytes: number,
  requireJsonContentType = false,
): Promise<
  | { ok: true; data: Record<string, unknown> }
  | { ok: false; status: number; error: string; closeAfter?: boolean }
> {
  const encoding = req.headers["content-encoding"];
  if (encoding !== undefined && encoding !== "" && encoding !== "identity") {
    return {
      ok: false,
      status: 415,
      error: "圧縮されたリクエストボディはサポートされていません。",
      closeAfter: true,
    };
  }

  const contentType = req.headers["content-type"] ?? "";
  const isJsonContentType = contentType.toLowerCase().startsWith("application/json");
  if (requireJsonContentType && !isJsonContentType) {
    return {
      ok: false,
      status: 415,
      error: "Content-Type: application/json が必要です。",
      closeAfter: true,
    };
  }

  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let oversized = false;
    let settled = false;

    const finish = (
      res:
        | { ok: true; data: Record<string, unknown> }
        | { ok: false; status: number; error: string; closeAfter?: boolean },
    ) => {
      if (settled) return;
      settled = true;
      resolve(res);
    };

    const contentLengthHeader = req.headers["content-length"];
    if (contentLengthHeader) {
      const declared = Number(contentLengthHeader);
      if (Number.isFinite(declared) && declared > maxBytes) {
        req.resume();
        finish({
          ok: false,
          status: 413,
          error: `リクエストボディが上限 (${maxBytes.toLocaleString()} B) を超過しています。`,
          closeAfter: true,
        });
        return;
      }
    }

    req.on("data", (chunk: Buffer) => {
      total += chunk.byteLength;
      if (total > maxBytes) {
        oversized = true;
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (oversized) {
        finish({
          ok: false,
          status: 413,
          error: `リクエストボディが上限 (${maxBytes.toLocaleString()} B) を超過しています。`,
          closeAfter: true,
        });
        return;
      }
      if (total === 0) {
        finish({ ok: true, data: {} });
        return;
      }
      if (!isJsonContentType) {
        finish({
          ok: false,
          status: 415,
          error: "Content-Type: application/json が必要です。",
          closeAfter: true,
        });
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
  const snapshotById = new Map<string, InspectResult>();
  const evalStore = new EvalStore({
    repoRoot: options.repoRoot,
    evalStorageRoot: options.evalStorageRoot,
  });
  let boundPort = options.port ?? 0;

  const sendEvalError = (res: http.ServerResponse, err: unknown, fallback: string) => {
    if (err instanceof RevisionConflictError) {
      sendJson(res, 409, { error: err.message });
      return;
    }
    if (err instanceof EvalNotFoundError) {
      sendJson(res, 404, { error: err.message });
      return;
    }
    if (err instanceof EvalValidationError) {
      sendJson(res, 400, { error: err.message });
      return;
    }
    sendJson(res, 400, { error: err instanceof Error ? err.message : fallback });
  };

  const checkEvalMutationFetchSite = (req: http.IncomingMessage): boolean => {
    const fetchSite = req.headers["sec-fetch-site"];
    if (fetchSite === undefined) return true;
    return fetchSite === "same-origin" || fetchSite === "none";
  };

  const inspectKey = (cwd: string, includeGlobal: boolean) => `${includeGlobal ? "G" : "W"}:${cwd}`;

  const rememberSnapshot = (result: InspectResult) => {
    snapshotById.set(result.snapshot.snapshotId, result);
    if (snapshotById.size > MAX_CACHED_SNAPSHOTS) {
      const oldest = snapshotById.keys().next().value;
      if (oldest !== undefined) {
        snapshotById.delete(oldest);
      }
    }
  };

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
    rememberSnapshot(result);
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
        const body = await readJsonBody(req, MAX_POST_BODY_BYTES, false);
        if (!body.ok) {
          sendJson(res, body.status, { error: body.error }, body.closeAfter);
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

      if (pathname === "/api/simulate/hooks" && method === "POST") {
        const body = await readJsonBody(req, MAX_POST_BODY_BYTES, true);
        if (!body.ok) {
          sendJson(res, body.status, { error: body.error }, body.closeAfter);
          return;
        }
        const snapshotId = typeof body.data.snapshotId === "string" ? body.data.snapshotId : "";
        const cached = snapshotById.get(snapshotId);
        if (!cached) {
          sendJson(res, 409, {
            error: "スナップショットが古いか存在しません。Rescan 後に再実行してください。",
          });
          return;
        }
        const eventRaw = typeof body.data.event === "string" ? body.data.event : "";
        if (!AGY_HOOK_EVENT_SET.has(eventRaw)) {
          sendJson(res, 400, { error: "無効な lifecycle event です。" });
          return;
        }
        const event = eventRaw as AgyHookEvent;
        const toolName = typeof body.data.toolName === "string" ? body.data.toolName : undefined;
        if (AGY_MATCHER_EVENTS.has(event) && (!toolName || toolName.trim().length === 0)) {
          sendJson(res, 400, { error: `${event} には toolName が必須です。` });
          return;
        }
        const includeCliPermissions = body.data.includeCliPermissions === true;
        const targetArg = typeof body.data.targetArg === "string" ? body.data.targetArg : null;

        try {
          const reader = new BoundedReader();
          const cliPermissions = await evaluateCliPermissions({
            includeCliPermissions,
            settingsPath: options.cliSettingsPath ?? null,
            toolName: AGY_MATCHER_EVENTS.has(event) ? (toolName ?? null) : null,
            targetArg,
            reader,
          });
          const simResult = simulateHooksDryRun({
            snapshotId,
            hookHandlers: cached.hookHandlers,
            event,
            toolName,
            targetArg: targetArg ?? undefined,
            cliPermissions,
          });
          sendJson(res, 200, simResult);
        } catch (err) {
          sendJson(res, 400, {
            error: err instanceof Error ? err.message : "Hooks ドライランに失敗しました。",
          });
        }
        return;
      }

      if (pathname === "/api/simulate/hook-contract" && method === "POST") {
        const body = await readJsonBody(req, MAX_CONTRACT_BODY_BYTES, true);
        if (!body.ok) {
          sendJson(res, body.status, { error: body.error }, body.closeAfter);
          return;
        }
        const eventRaw = typeof body.data.event === "string" ? body.data.event : "";
        if (!AGY_HOOK_EVENT_SET.has(eventRaw)) {
          sendJson(res, 400, { error: "無効な lifecycle event です。" });
          return;
        }
        if (typeof body.data.stdoutText !== "string") {
          sendJson(res, 400, { error: "stdoutText 文字列が必須です。" });
          return;
        }
        const contractResult = validateHookContract(eventRaw as AgyHookEvent, body.data.stdoutText);
        sendJson(res, 200, contractResult);
        return;
      }

      if (pathname === "/api/simulate/mcp-tax" && method === "POST") {
        const body = await readJsonBody(req, MAX_MCP_BODY_BYTES, true);
        if (!body.ok) {
          sendJson(res, body.status, { error: body.error }, body.closeAfter);
          return;
        }
        const snapshotId = typeof body.data.snapshotId === "string" ? body.data.snapshotId : "";
        const cached = snapshotById.get(snapshotId);
        if (!cached) {
          sendJson(res, 409, {
            error: "スナップショットが古いか存在しません。Rescan 後に再実行してください。",
          });
          return;
        }
        const serverItemId =
          typeof body.data.serverItemId === "string" ? body.data.serverItemId : "";
        if (!serverItemId) {
          sendJson(res, 400, { error: "serverItemId が必須です。" });
          return;
        }
        const serverExists = cached.snapshot.items.some(
          (it) => it.id === serverItemId && it.category === "mcp",
        );
        if (!serverExists) {
          sendJson(res, 404, { error: "対象の MCP サーバーが見つかりません。" });
          return;
        }
        const excludedToolNames =
          Array.isArray(body.data.excludedToolNames) &&
          body.data.excludedToolNames.every((v) => typeof v === "string")
            ? body.data.excludedToolNames
            : [];

        try {
          const mcpResult = simulateMcpSchemaCost({
            snapshotId,
            serverItemId,
            toolsList: body.data.toolsList,
            excludedToolNames,
          });
          sendJson(res, 200, mcpResult);
        } catch (err) {
          sendJson(res, 400, {
            error: err instanceof Error ? err.message : "MCP スキーマ計測に失敗しました。",
          });
        }
        return;
      }

      if (pathname === "/api/eval/suite" && method === "GET") {
        try {
          const [storagePathDisplay, suite] = await Promise.all([
            evalStore.getStorageDisplayPath(),
            evalStore.readSuite(),
          ]);
          sendJson(res, 200, { storagePathDisplay, suite });
        } catch (err) {
          sendEvalError(res, err, "Eval データの読取に失敗しました。");
        }
        return;
      }

      if (pathname.startsWith("/api/eval/") && method !== "GET" && method !== "HEAD") {
        if (!checkEvalMutationFetchSite(req)) {
          sendJson(res, 403, { error: "クロスサイト変更リクエストは拒否されました。" });
          return;
        }
      }

      if (pathname === "/api/eval/variants/pin" && method === "POST") {
        const body = await readJsonBody(req, MAX_POST_BODY_BYTES, true);
        if (!body.ok) {
          sendJson(res, body.status, { error: body.error }, body.closeAfter);
          return;
        }
        const expectedRevision =
          typeof body.data.expectedRevision === "number" ? body.data.expectedRevision : -1;
        const slot = body.data.slot === "A" || body.data.slot === "B" ? body.data.slot : null;
        const snapshotId = typeof body.data.snapshotId === "string" ? body.data.snapshotId : "";
        if (!slot) {
          sendJson(res, 400, { error: "slot は A または B が必須です。" });
          return;
        }
        const cached = snapshotById.get(snapshotId);
        if (!cached) {
          sendJson(res, 409, {
            error: "スナップショットが古いか存在しません。Rescan 後に再実行してください。",
          });
          return;
        }
        try {
          const [storagePathDisplay, suite] = await Promise.all([
            evalStore.getStorageDisplayPath(),
            evalStore.pinVariant({
              expectedRevision,
              slot,
              manifest: cached.snapshot.manifest,
            }),
          ]);
          sendJson(res, 200, { storagePathDisplay, suite });
        } catch (err) {
          sendEvalError(res, err, "Variant の固定に失敗しました。");
        }
        return;
      }

      if (pathname === "/api/eval/runs/import" && method === "POST") {
        const body = await readJsonBody(req, MAX_EVAL_IMPORT_BODY_BYTES, true);
        if (!body.ok) {
          sendJson(res, body.status, { error: body.error }, body.closeAfter);
          return;
        }
        const expectedRevision =
          typeof body.data.expectedRevision === "number" ? body.data.expectedRevision : -1;
        const caseId = typeof body.data.caseId === "string" ? body.data.caseId : "";
        try {
          const variant = sanitizeVariant(body.data.variant);
          const bindingState = sanitizeBindingState(body.data.bindingState);
          const manifestHash =
            typeof body.data.manifestHash === "string" && body.data.manifestHash.trim()
              ? body.data.manifestHash.trim().slice(0, 64)
              : null;
          const telemetry = sanitizeTelemetry(body.data.telemetry);
          const [storagePathDisplay, imported] = await Promise.all([
            evalStore.getStorageDisplayPath(),
            evalStore.importRun({
              expectedRevision,
              caseId,
              variant,
              bindingState,
              manifestHash,
              telemetry,
            }),
          ]);
          sendJson(res, 200, {
            storagePathDisplay,
            suite: imported.suite,
            runId: imported.runId,
            deduplicated: imported.deduplicated,
          });
        } catch (err) {
          sendEvalError(res, err, "実行記録のインポートに失敗しました。");
        }
        return;
      }

      if (pathname.startsWith("/api/eval/runs/") && (method === "PATCH" || method === "DELETE")) {
        const runId = pathname.slice("/api/eval/runs/".length);
        if (!/^run_[0-9a-f]{16}$/.test(runId)) {
          sendJson(res, 400, { error: "無効な runId です。" });
          return;
        }
        if (method === "DELETE") {
          const body = await readJsonBody(req, MAX_POST_BODY_BYTES, true);
          if (!body.ok) {
            sendJson(res, body.status, { error: body.error }, body.closeAfter);
            return;
          }
          const expectedRevision =
            typeof body.data.expectedRevision === "number" ? body.data.expectedRevision : -1;
          try {
            const [storagePathDisplay, suite] = await Promise.all([
              evalStore.getStorageDisplayPath(),
              evalStore.deleteRun({ expectedRevision, runId }),
            ]);
            sendJson(res, 200, { storagePathDisplay, suite });
          } catch (err) {
            sendEvalError(res, err, "実行記録の削除に失敗しました。");
          }
          return;
        }

        const body = await readJsonBody(req, MAX_CONTRACT_BODY_BYTES, true);
        if (!body.ok) {
          sendJson(res, body.status, { error: body.error }, body.closeAfter);
          return;
        }
        const expectedRevision =
          typeof body.data.expectedRevision === "number" ? body.data.expectedRevision : -1;
        try {
          const patch: Parameters<EvalStore["updateRun"]>[0]["patch"] = {};
          if (body.data.caseId !== undefined) {
            patch.caseId = typeof body.data.caseId === "string" ? body.data.caseId : "";
          }
          if (body.data.variant !== undefined) {
            patch.variant = sanitizeVariant(body.data.variant);
          }
          if (body.data.bindingState !== undefined) {
            patch.bindingState = sanitizeBindingState(body.data.bindingState);
          }
          if (body.data.manifestHash !== undefined) {
            patch.manifestHash =
              typeof body.data.manifestHash === "string" && body.data.manifestHash.trim()
                ? body.data.manifestHash.trim().slice(0, 64)
                : null;
          }
          if (body.data.outcome !== undefined) {
            patch.outcome = sanitizeOutcome(body.data.outcome);
          }
          if (body.data.evidenceAnchors !== undefined) {
            patch.evidenceAnchors = sanitizeAnchors(body.data.evidenceAnchors);
          }
          if (body.data.failureTags !== undefined) {
            patch.failureTags = sanitizeTags(body.data.failureTags);
          }
          if (body.data.rootCauseNote !== undefined) {
            patch.rootCauseNote =
              typeof body.data.rootCauseNote === "string" ? body.data.rootCauseNote : "";
          }
          if (body.data.rubricVersion !== undefined) {
            patch.rubricVersion =
              typeof body.data.rubricVersion === "number" &&
              Number.isInteger(body.data.rubricVersion)
                ? body.data.rubricVersion
                : null;
          }
          if (body.data.rubricChecks !== undefined && isRecord(body.data.rubricChecks)) {
            const checks: Record<string, boolean | null> = {};
            for (const [k, v] of Object.entries(body.data.rubricChecks)) {
              if (typeof v === "boolean" || v === null) checks[k] = v;
            }
            patch.rubricChecks = checks;
          }

          const [storagePathDisplay, suite] = await Promise.all([
            evalStore.getStorageDisplayPath(),
            evalStore.updateRun({ expectedRevision, runId, patch }),
          ]);
          sendJson(res, 200, { storagePathDisplay, suite });
        } catch (err) {
          sendEvalError(res, err, "実行記録の更新に失敗しました。");
        }
        return;
      }

      if (pathname === "/api/eval/rubrics" && method === "POST") {
        const body = await readJsonBody(req, MAX_CONTRACT_BODY_BYTES, true);
        if (!body.ok) {
          sendJson(res, body.status, { error: body.error }, body.closeAfter);
          return;
        }
        const expectedRevision =
          typeof body.data.expectedRevision === "number" ? body.data.expectedRevision : -1;
        try {
          const criteria = sanitizeCriteriaInput(body.data.criteria);
          const [storagePathDisplay, suite] = await Promise.all([
            evalStore.getStorageDisplayPath(),
            evalStore.createRubricVersion({ expectedRevision, criteria }),
          ]);
          sendJson(res, 200, { storagePathDisplay, suite });
        } catch (err) {
          sendEvalError(res, err, "Rubric の保存に失敗しました。");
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
