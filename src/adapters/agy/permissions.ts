import path from "node:path";
import type { BoundedReader } from "../../core/boundedReader.js";
import type {
  CliPermissionDecision,
  CliPermissionList,
  CliPermissionRuleMatch,
  CliPermissionsEvaluation,
} from "../../core/types.js";
import { evaluateSafeMatcher, globToSafeRegex } from "./safeRegex.js";

const DISPLAY_SOURCE_PATH = "~/.gemini/antigravity-cli/settings.json";
const MAX_RULES_PER_LIST = 500;

function isRecord(val: unknown): val is Record<string, unknown> {
  return val !== null && typeof val === "object" && !Array.isArray(val);
}

function isStringArray(val: unknown): val is string[] {
  return Array.isArray(val) && val.every((v) => typeof v === "string");
}

export function mapToolNameToPermissionAction(toolName: string | null): string | null {
  if (!toolName) return null;
  const trimmed = toolName.trim();
  if (!trimmed) return null;

  if (trimmed === "run_command") return "command";
  if (trimmed === "read_file" || trimmed === "view_file") return "read_file";
  if (
    trimmed === "write_file" ||
    trimmed === "edit_file" ||
    trimmed === "write_to_file" ||
    trimmed === "replace_file_content"
  ) {
    return "write_file";
  }
  if (trimmed === "read_url" || trimmed === "read_url_content") return "read_url";
  if (trimmed === "execute_url" || trimmed.startsWith("browser_")) return "execute_url";
  if (trimmed.startsWith("mcp_")) return "mcp";
  return null;
}

export interface ParsedPermissionRule {
  list: CliPermissionList;
  raw: string;
  action: string;
  target: string;
  mode: "wildcard" | "regex" | "glob" | "prefix" | "invalid";
  error?: string;
}

export function parsePermissionRule(list: CliPermissionList, raw: string): ParsedPermissionRule {
  const match = /^([a-z_]+)\((.*)\)$/.exec(raw.trim());
  if (!match) {
    return {
      list,
      raw,
      action: "",
      target: "",
      mode: "invalid",
      error: "action(target) 形式ではありません。",
    };
  }
  const action = match[1];
  const target = match[2];
  if (target === "*") {
    return { list, raw, action, target, mode: "wildcard" };
  }
  if (target.startsWith("regex:")) {
    return { list, raw, action, target, mode: "regex" };
  }
  if (target.includes("*")) {
    return { list, raw, action, target, mode: "glob" };
  }
  return { list, raw, action, target, mode: "prefix" };
}

function evaluateRuleAgainstTarget(
  rule: ParsedPermissionRule,
  targetArg: string,
): { matched: boolean; error?: string } {
  switch (rule.mode) {
    case "invalid":
      return { matched: false, error: rule.error };
    case "wildcard":
      return { matched: true };
    case "regex": {
      const pattern = rule.target.slice("regex:".length);
      const res = evaluateSafeMatcher(pattern, targetArg);
      if (res.kind === "matched") return { matched: true };
      if (res.kind === "skipped") return { matched: false };
      return { matched: false, error: res.reason };
    }
    case "glob": {
      const res = evaluateSafeMatcher(globToSafeRegex(rule.target), targetArg);
      if (res.kind === "matched") return { matched: true };
      if (res.kind === "skipped") return { matched: false };
      return { matched: false, error: res.reason };
    }
    case "prefix": {
      if (targetArg === rule.target) {
        return { matched: true };
      }
      if (rule.action === "command") {
        return { matched: targetArg.startsWith(`${rule.target} `) };
      }
      return { matched: targetArg.startsWith(rule.target) };
    }
  }
}

function extractPermissionsOnly(
  parsed: unknown,
): { deny: string[]; ask: string[]; allow: string[] } | null {
  if (!isRecord(parsed) || !isRecord(parsed.permissions)) {
    return null;
  }
  const perms = parsed.permissions;
  return {
    deny: isStringArray(perms.deny) ? perms.deny.slice(0, MAX_RULES_PER_LIST) : [],
    ask: isStringArray(perms.ask) ? perms.ask.slice(0, MAX_RULES_PER_LIST) : [],
    allow: isStringArray(perms.allow) ? perms.allow.slice(0, MAX_RULES_PER_LIST) : [],
  };
}

export async function evaluateCliPermissions(params: {
  includeCliPermissions: boolean;
  settingsPath: string | null;
  toolName: string | null;
  targetArg: string | null;
  reader: BoundedReader;
}): Promise<CliPermissionsEvaluation> {
  const { includeCliPermissions, settingsPath, toolName, targetArg, reader } = params;
  const mappedAction = mapToolNameToPermissionAction(toolName);

  if (!includeCliPermissions) {
    return {
      evaluated: false,
      sourcePath: DISPLAY_SOURCE_PATH,
      status: "not_evaluated",
      mappedAction,
      decision: "not_evaluated",
      counts: { deny: 0, ask: 0, allow: 0 },
      matchedRules: [],
      applicableRulesCount: 0,
      invalidRuleCount: 0,
      note: "未評価（オプトインで ~/.gemini/antigravity-cli/settings.json の permissions を読取可能）",
    };
  }

  if (!settingsPath) {
    return {
      evaluated: true,
      sourcePath: DISPLAY_SOURCE_PATH,
      status: "not_found",
      mappedAction,
      decision: "not_found",
      counts: { deny: 0, ask: 0, allow: 0 },
      matchedRules: [],
      applicableRulesCount: 0,
      invalidRuleCount: 0,
      note: "CLI settings.json のパスが未設定です。",
    };
  }

  const baseDir = path.dirname(settingsPath);
  const read = await reader.readFileConfined(settingsPath, baseDir, [baseDir]);
  if (!read.ok) {
    const blocked = read.reason === "blocked_outside_root" || read.reason === "symlink_escape";
    return {
      evaluated: true,
      sourcePath: DISPLAY_SOURCE_PATH,
      status: blocked ? "blocked" : "not_found",
      mappedAction,
      decision: blocked ? "error" : "not_found",
      counts: { deny: 0, ask: 0, allow: 0 },
      matchedRules: [],
      applicableRulesCount: 0,
      invalidRuleCount: 0,
      note: blocked
        ? `symlink 逸脱または許可ルート外のため読取をブロックしました。`
        : "CLI settings.json が見つかりませんでした。",
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(read.content);
  } catch {
    return {
      evaluated: true,
      sourcePath: DISPLAY_SOURCE_PATH,
      status: "invalid_json",
      mappedAction,
      decision: "error",
      counts: { deny: 0, ask: 0, allow: 0 },
      matchedRules: [],
      applicableRulesCount: 0,
      invalidRuleCount: 0,
      note: "CLI settings.json の JSON 構文が不正です。",
    };
  }

  const perms = extractPermissionsOnly(parsed);
  if (!perms) {
    return {
      evaluated: true,
      sourcePath: DISPLAY_SOURCE_PATH,
      status: "empty",
      mappedAction,
      decision: "unmatched",
      counts: { deny: 0, ask: 0, allow: 0 },
      matchedRules: [],
      applicableRulesCount: 0,
      invalidRuleCount: 0,
      note: "permissions ブロックが定義されていません。",
    };
  }

  const rawDeny = perms.deny;
  const rawAsk = perms.ask;
  const rawAllow = perms.allow;
  const counts = { deny: rawDeny.length, ask: rawAsk.length, allow: rawAllow.length };

  const allParsed: ParsedPermissionRule[] = [
    ...rawDeny.map((r) => parsePermissionRule("deny", r)),
    ...rawAsk.map((r) => parsePermissionRule("ask", r)),
    ...rawAllow.map((r) => parsePermissionRule("allow", r)),
  ];

  const invalidRuleCount = allParsed.filter((r) => r.mode === "invalid").length;
  const applicable = mappedAction ? allParsed.filter((r) => r.action === mappedAction) : [];
  const trimmedArg = targetArg?.trim() ?? "";

  if (!mappedAction) {
    return {
      evaluated: true,
      sourcePath: DISPLAY_SOURCE_PATH,
      status: "loaded",
      mappedAction: null,
      decision: "unmatched",
      counts,
      matchedRules: [],
      applicableRulesCount: 0,
      invalidRuleCount,
      note: toolName
        ? `ツール "${toolName}" は既知の permissions action にマッピングされていません。`
        : "このイベントにはツール単位の permissions 評価はありません。",
    };
  }

  if (!trimmedArg) {
    return {
      evaluated: true,
      sourcePath: DISPLAY_SOURCE_PATH,
      status: "loaded",
      mappedAction,
      decision: "unmatched",
      counts,
      matchedRules: [],
      applicableRulesCount: applicable.length,
      invalidRuleCount,
      note: "Target Argument を入力すると Deny > Ask > Allow の静的優先判定を表示します。",
    };
  }

  const matchedRules: CliPermissionRuleMatch[] = [];
  let extraInvalid = 0;

  for (const rule of applicable) {
    const evalRes = evaluateRuleAgainstTarget(rule, trimmedArg);
    if (evalRes.error) {
      extraInvalid += 1;
    }
    if (evalRes.matched) {
      matchedRules.push({
        list: rule.list,
        raw: rule.raw,
        action: rule.action,
        target: rule.target,
        mode: rule.mode,
        matched: true,
      });
    } else if (evalRes.error) {
      matchedRules.push({
        list: rule.list,
        raw: rule.raw,
        action: rule.action,
        target: rule.target,
        mode: rule.mode,
        matched: false,
        error: evalRes.error,
      });
    }
  }

  const listRank: Record<CliPermissionList, number> = { deny: 0, ask: 1, allow: 2 };
  matchedRules.sort((a, b) => listRank[a.list] - listRank[b.list]);

  let decision: CliPermissionDecision = "unmatched";
  if (matchedRules.some((r) => r.matched && r.list === "deny")) {
    decision = "deny";
  } else if (matchedRules.some((r) => r.matched && r.list === "ask")) {
    decision = "ask";
  } else if (matchedRules.some((r) => r.matched && r.list === "allow")) {
    decision = "allow";
  }

  const note =
    decision === "unmatched"
      ? `一致する ${mappedAction}(...) ルールなし（実行モード・既定ポリシーは実行時のみ）`
      : `Deny > Ask > Allow 優先順位で静的判定: ${decision.toUpperCase()}（permissions ブロックのみ読取・Sandbox は実行時のみ）`;

  return {
    evaluated: true,
    sourcePath: DISPLAY_SOURCE_PATH,
    status: "loaded",
    mappedAction,
    decision,
    counts,
    matchedRules,
    applicableRulesCount: applicable.length,
    invalidRuleCount: invalidRuleCount + extraInvalid,
    note,
  };
}
