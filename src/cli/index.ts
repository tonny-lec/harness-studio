#!/usr/bin/env node
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AGY_HOOK_EVENT_SET, AGY_MATCHER_EVENTS } from "../adapters/agy/constants.js";
import { agyAdapter } from "../adapters/agy/inspectAgy.js";
import { evaluateCliPermissions } from "../adapters/agy/permissions.js";
import { simulateHooksDryRun } from "../adapters/agy/simulateHooks.js";
import { BoundedReader } from "../core/boundedReader.js";
import type { AgyHookEvent } from "../core/types.js";
import { createHarnessServer } from "../server/createServer.js";

interface ParsedArgs {
  command: "inspect" | "simulate" | "serve" | "help";
  cwd?: string;
  repo?: string;
  port: number;
  includeGlobal: boolean;
  json: boolean;
  openBrowser: boolean;
  event: AgyHookEvent;
  toolName?: string;
  targetArg?: string;
  includeCliPermissions: boolean;
}

function parseCliArgs(argv: string[]): ParsedArgs | { error: string } {
  const first = argv[0];
  if (!first || first === "-h" || first === "--help" || first === "help") {
    return {
      command: "help",
      port: 0,
      includeGlobal: true,
      json: false,
      openBrowser: true,
      event: "PreToolUse",
      includeCliPermissions: false,
    };
  }
  if (first !== "inspect" && first !== "simulate" && first !== "serve") {
    return { error: `不明なサブコマンド: ${first}` };
  }

  let cwd: string | undefined;
  let repo: string | undefined;
  let port = 0;
  let includeGlobal = true;
  let json = false;
  let openBrowser = true;
  let event: AgyHookEvent = "PreToolUse";
  let toolName: string | undefined;
  let targetArg: string | undefined;
  let includeCliPermissions = false;

  for (let i = 1; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--cwd") {
      const next = argv[++i];
      if (!next) return { error: "--cwd にはパスが必要です。" };
      cwd = next;
    } else if (arg === "--repo") {
      const next = argv[++i];
      if (!next) return { error: "--repo にはパスが必要です。" };
      repo = next;
    } else if (arg === "--port") {
      const next = argv[++i];
      const num = Number(next);
      if (!next || !Number.isInteger(num) || num < 0 || num > 65535) {
        return { error: "--port には 0〜65535 の整数が必要です。" };
      }
      port = num;
    } else if (arg === "--event") {
      const next = argv[++i];
      if (!next || !AGY_HOOK_EVENT_SET.has(next)) {
        return {
          error:
            "--event には SessionStart / PreToolUse / PostToolUse / PreInvocation / PostInvocation / Stop が必要です。",
        };
      }
      event = next as AgyHookEvent;
    } else if (arg === "--tool") {
      const next = argv[++i];
      if (!next) return { error: "--tool にはツール名が必要です。" };
      toolName = next;
    } else if (arg === "--arg") {
      const next = argv[++i];
      if (!next) return { error: "--arg には引数文字列が必要です。" };
      targetArg = next;
    } else if (arg === "--include-cli-permissions") {
      includeCliPermissions = true;
    } else if (arg === "--no-global") {
      includeGlobal = false;
    } else if (arg === "--json") {
      json = true;
    } else if (arg === "--no-open") {
      openBrowser = false;
    } else if (arg === "-h" || arg === "--help") {
      return {
        command: "help",
        port: 0,
        includeGlobal: true,
        json: false,
        openBrowser: true,
        event: "PreToolUse",
        includeCliPermissions: false,
      };
    } else {
      return { error: `不明なオプション: ${arg}` };
    }
  }

  return {
    command: first,
    cwd,
    repo,
    port,
    includeGlobal,
    json,
    openBrowser,
    event,
    toolName,
    targetArg,
    includeCliPermissions,
  };
}

async function detectRepoRoot(startDir: string): Promise<string> {
  let current = path.resolve(startDir);
  while (true) {
    try {
      await fs.access(path.join(current, ".git"));
      return current;
    } catch {
      const parent = path.dirname(current);
      if (parent === current) {
        return path.resolve(startDir);
      }
      current = parent;
    }
  }
}

function printHelp(): void {
  process.stdout.write(`Harness Studio (Phase 1–3: Inspect + Simulate + Evaluate for Antigravity)

使い方:
  harness-studio inspect [options]    ハーネス構成と診断結果を出力
  harness-studio simulate [options]   Hooks 静的ドライランと任意の CLI permissions 評価
  harness-studio serve [options]      ローカル Web UI を起動 (127.0.0.1 専用)

共通オプション:
  --cwd <dir>       対象ディレクトリ (既定: カレントディレクトリ)
  --repo <dir>      リポジトリルート (既定: .git を上位探索)
  --no-global       ~/.gemini/config をスキャン対象から外す
  --json            JSON 形式で出力 (inspect / simulate)

simulate オプション:
  --event <name>              ライフサイクルイベント (既定: PreToolUse)
  --tool <name>               matcher 対象ツール名 (PreToolUse/PostToolUse 既定: run_command)
  --arg <value>               CLI permissions 評価用の対象引数 (任意)
  --include-cli-permissions   ~/.gemini/antigravity-cli/settings.json の permissions を明示読取

serve オプション:
  --port <n>        待受ポート (既定: 0 = 自動)
  --no-open         起動時にブラウザを自動で開かない
`);
}

function openUrlInBrowser(url: string): void {
  const platform = process.platform;
  const cmd = platform === "darwin" ? "open" : platform === "win32" ? "cmd" : "xdg-open";
  const args = platform === "win32" ? ["/c", "start", "", url] : [url];
  try {
    const child = spawn(cmd, args, { stdio: "ignore", detached: true });
    child.on("error", () => {
      process.stderr.write("ブラウザ自動起動に失敗しました。上記 URL を手動で開いてください。\n");
    });
    child.unref();
  } catch {
    process.stderr.write("ブラウザ自動起動に失敗しました。上記 URL を手動で開いてください。\n");
  }
}

async function main(): Promise<void> {
  const parsed = parseCliArgs(process.argv.slice(2));
  if ("error" in parsed) {
    process.stderr.write(`Error: ${parsed.error}\n`);
    printHelp();
    process.exitCode = 2;
    return;
  }

  if (parsed.command === "help") {
    printHelp();
    return;
  }

  const targetCwdAbs = path.resolve(parsed.cwd ?? process.cwd());
  const repoRoot = parsed.repo ? path.resolve(parsed.repo) : await detectRepoRoot(targetCwdAbs);
  const globalRoot = path.join(os.homedir(), ".gemini", "config");
  const cliSettingsPath = path.join(os.homedir(), ".gemini", "antigravity-cli", "settings.json");
  const relCwd = path.relative(repoRoot, targetCwdAbs).split(path.sep).join("/") || ".";

  if (parsed.command === "inspect") {
    const reader = new BoundedReader();
    const { snapshot } = await agyAdapter.inspect(
      {
        repoRoot,
        targetCwd: targetCwdAbs,
        globalRoot,
        includeGlobal: parsed.includeGlobal,
      },
      reader,
    );

    if (parsed.json) {
      process.stdout.write(`${JSON.stringify(snapshot, null, 2)}\n`);
      return;
    }

    const crit = snapshot.diagnostics.filter((d) => d.severity === "critical").length;
    const warn = snapshot.diagnostics.filter((d) => d.severity === "warning").length;
    const trim = snapshot.diagnostics.filter((d) => d.severity === "trim").length;
    process.stdout.write(
      [
        `Harness Studio (${snapshot.adapterId}) — ${snapshot.repoName}`,
        `CWD: ${snapshot.targetCwd}  Global: ${snapshot.includeGlobal ? "ON" : "OFF"}  Coverage: ${snapshot.coverage.status}`,
        `Rules Budget (推定): ${snapshot.budget.estimatedUsedTokens.toLocaleString()} / ${snapshot.budget.capTokens.toLocaleString()} est. tokens (${snapshot.budget.utilizationPercent}%)`,
        `Items: ${snapshot.items.length}  Findings: Critical ${crit} / Warning ${warn} / Trim ${trim}`,
        "",
        ...snapshot.diagnostics.map(
          (d) => `[${d.severity.toUpperCase()}] (${d.precision}) ${d.title} — ${d.targetPath}`,
        ),
        "",
      ].join("\n"),
    );
    return;
  }

  if (parsed.command === "simulate") {
    const reader = new BoundedReader();
    const { snapshot, hookHandlers } = await agyAdapter.inspect(
      {
        repoRoot,
        targetCwd: targetCwdAbs,
        globalRoot,
        includeGlobal: parsed.includeGlobal,
      },
      reader,
    );
    const effectiveTool = AGY_MATCHER_EVENTS.has(parsed.event)
      ? (parsed.toolName ?? "run_command")
      : undefined;
    const cliPermissions = await evaluateCliPermissions({
      includeCliPermissions: parsed.includeCliPermissions,
      settingsPath: cliSettingsPath,
      toolName: effectiveTool ?? null,
      targetArg: parsed.targetArg ?? null,
      reader,
    });
    const simResult = simulateHooksDryRun({
      snapshotId: snapshot.snapshotId,
      hookHandlers,
      event: parsed.event,
      toolName: effectiveTool,
      targetArg: parsed.targetArg,
      cliPermissions,
    });

    if (parsed.json) {
      process.stdout.write(`${JSON.stringify(simResult, null, 2)}\n`);
      return;
    }

    process.stdout.write(
      [
        `Harness Studio Simulate (${simResult.event}${simResult.toolName ? ` / ${simResult.toolName}` : ""})`,
        `Matched: ${simResult.matchedCount}  Skipped: ${simResult.skippedCount}  Invalid: ${simResult.invalidCount}  Serial timeout ceiling: ${simResult.serialTimeoutSeconds}s (仮定・表示順は実行順未保証)`,
        `CLI Permissions: ${cliPermissions.decision} (${cliPermissions.note})`,
        "",
        ...simResult.handlers.map(
          (h) =>
            `[${h.matchState.toUpperCase()}] ${h.sourceLabel} / ${h.hookName} — ${h.reasonText}`,
        ),
        "",
      ].join("\n"),
    );
    return;
  }

  const cliDir = path.dirname(fileURLToPath(import.meta.url));
  const staticDir = path.resolve(cliDir, "..", "..", "dist");
  const srv = createHarnessServer({
    adapter: agyAdapter,
    repoRoot,
    defaultCwd: relCwd,
    globalRoot,
    cliSettingsPath,
    defaultIncludeGlobal: parsed.includeGlobal,
    staticDir,
    port: parsed.port,
  });

  await srv.start();
  const launchUrl = srv.getUrl(true);
  process.stdout.write(`Harness Studio running at ${launchUrl}\n`);
  process.stdout.write(`Target repo: ${repoRoot} (CWD: ${relCwd})\n`);
  process.stdout.write("Press Ctrl+C to stop.\n");

  if (parsed.openBrowser) {
    openUrlInBrowser(launchUrl);
  }

  const shutdown = async () => {
    await srv.stop();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  process.stderr.write(`Error: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exitCode = 1;
});
