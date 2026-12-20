import type { ParsedHookHandlerRecord } from "../../core/adapter.js";
import type {
  AgyHookEvent,
  CliPermissionsEvaluation,
  HookContractIssue,
  HookContractResponse,
  HookDryRunResponse,
  HookHandlerDryRun,
} from "../../core/types.js";
import { AGY_MATCHER_EVENTS } from "./constants.js";
import { evaluateSafeMatcher } from "./safeRegex.js";

const MAX_SIMULATION_EVALS = 500;

function isRecord(val: unknown): val is Record<string, unknown> {
  return val !== null && typeof val === "object" && !Array.isArray(val);
}

export function simulateHooksDryRun(params: {
  snapshotId: string;
  hookHandlers: readonly ParsedHookHandlerRecord[];
  event: AgyHookEvent;
  toolName?: string;
  targetArg?: string;
  cliPermissions: CliPermissionsEvaluation;
}): HookDryRunResponse {
  const { snapshotId, hookHandlers, event, cliPermissions } = params;
  const requiresTool = AGY_MATCHER_EVENTS.has(event);
  const normalizedTool = requiresTool ? (params.toolName?.trim() ?? "") : null;

  if (requiresTool && (!normalizedTool || normalizedTool.length === 0)) {
    throw new Error(`${event} のシミュレーションには toolName が必須です。`);
  }

  const normalizedArg = params.targetArg?.trim() || null;

  const relevant = hookHandlers
    .filter((rec) => rec.event === event || rec.isMisplaced === true)
    .slice(0, MAX_SIMULATION_EVALS);

  const handlers: HookHandlerDryRun[] = [];
  let matchedCount = 0;
  let skippedCount = 0;
  let invalidCount = 0;
  let serialTimeoutSeconds = 0;

  for (const rec of relevant) {
    if (rec.isMisplaced) {
      invalidCount += 1;
      handlers.push({
        id: rec.id,
        sourceItemId: rec.sourceItemId,
        sourcePath: rec.sourcePath,
        sourceLabel: rec.sourceLabel,
        scope: rec.scope,
        hookName: rec.hookName,
        event: rec.event,
        groupIndex: rec.groupIndex,
        handlerIndex: rec.handlerIndex,
        enabled: rec.enabled,
        matcher: rec.matcher,
        matchState: "misplaced",
        reasonCode: "PLUGIN_HOOKS_MISPLACED",
        reasonText:
          rec.invalidReason?.message ??
          "ネイティブプラグイン直下の hooks.json が必須のため読み込まれません。",
        timeoutSeconds: null,
        isDefaultTimeout: false,
        failPolicy: "fail_open",
      });
      continue;
    }

    if (rec.invalidReason) {
      invalidCount += 1;
      handlers.push({
        id: rec.id,
        sourceItemId: rec.sourceItemId,
        sourcePath: rec.sourcePath,
        sourceLabel: rec.sourceLabel,
        scope: rec.scope,
        hookName: rec.hookName,
        event: rec.event,
        groupIndex: rec.groupIndex,
        handlerIndex: rec.handlerIndex,
        enabled: rec.enabled,
        matcher: rec.matcher,
        matchState: "malformed",
        reasonCode: rec.invalidReason.code,
        reasonText: rec.invalidReason.message,
        timeoutSeconds: rec.timeoutSeconds,
        isDefaultTimeout: rec.isDefaultTimeout,
        failPolicy: "fail_open",
      });
      continue;
    }

    if (!rec.enabled) {
      skippedCount += 1;
      handlers.push({
        id: rec.id,
        sourceItemId: rec.sourceItemId,
        sourcePath: rec.sourcePath,
        sourceLabel: rec.sourceLabel,
        scope: rec.scope,
        hookName: rec.hookName,
        event: rec.event,
        groupIndex: rec.groupIndex,
        handlerIndex: rec.handlerIndex,
        enabled: false,
        matcher: rec.matcher,
        matchState: "disabled",
        reasonCode: "HOOK_DISABLED",
        reasonText: "enabled: false により無効化されています。",
        timeoutSeconds: rec.timeoutSeconds,
        isDefaultTimeout: rec.isDefaultTimeout,
        failPolicy: "fail_open",
      });
      continue;
    }

    if (!requiresTool) {
      matchedCount += 1;
      serialTimeoutSeconds += rec.timeoutSeconds ?? 30;
      handlers.push({
        id: rec.id,
        sourceItemId: rec.sourceItemId,
        sourcePath: rec.sourcePath,
        sourceLabel: rec.sourceLabel,
        scope: rec.scope,
        hookName: rec.hookName,
        event: rec.event,
        groupIndex: rec.groupIndex,
        handlerIndex: rec.handlerIndex,
        enabled: true,
        matcher: null,
        matchState: "matched",
        reasonCode: "EVENT_MATCH",
        reasonText: `${event} は matcher 非対応のため全実行時に起動します。`,
        timeoutSeconds: rec.timeoutSeconds ?? 30,
        isDefaultTimeout: rec.isDefaultTimeout,
        failPolicy: "fail_open",
      });
      continue;
    }

    const matcherStr = rec.matcher ?? "";
    const evalRes = evaluateSafeMatcher(matcherStr, normalizedTool ?? "");
    if (evalRes.kind === "matched") {
      matchedCount += 1;
      serialTimeoutSeconds += rec.timeoutSeconds ?? 30;
      handlers.push({
        id: rec.id,
        sourceItemId: rec.sourceItemId,
        sourcePath: rec.sourcePath,
        sourceLabel: rec.sourceLabel,
        scope: rec.scope,
        hookName: rec.hookName,
        event: rec.event,
        groupIndex: rec.groupIndex,
        handlerIndex: rec.handlerIndex,
        enabled: true,
        matcher: matcherStr,
        matchState: "matched",
        matchSpan: evalRes.matchSpan,
        ambiguousPartialMatch: false,
        reasonCode: evalRes.isWildcard ? "MATCHER_WILDCARD" : "MATCHER_EXACT",
        reasonText: evalRes.isWildcard
          ? `ワイルドカード "${matcherStr || '""'}" が ${normalizedTool} に一致。`
          : `matcher "${matcherStr}" が ${normalizedTool} に完全一致。`,
        timeoutSeconds: rec.timeoutSeconds ?? 30,
        isDefaultTimeout: rec.isDefaultTimeout,
        failPolicy: "fail_open",
      });
    } else if (evalRes.kind === "skipped") {
      skippedCount += 1;
      handlers.push({
        id: rec.id,
        sourceItemId: rec.sourceItemId,
        sourcePath: rec.sourcePath,
        sourceLabel: rec.sourceLabel,
        scope: rec.scope,
        hookName: rec.hookName,
        event: rec.event,
        groupIndex: rec.groupIndex,
        handlerIndex: rec.handlerIndex,
        enabled: true,
        matcher: matcherStr,
        matchState: "skipped",
        ambiguousPartialMatch: evalRes.ambiguousPartialMatch,
        reasonCode: evalRes.ambiguousPartialMatch ? "MATCHER_PARTIAL_ONLY" : "MATCHER_NO_MATCH",
        reasonText: evalRes.ambiguousPartialMatch
          ? `完全一致はしませんが部分一致します（CLI バージョン差異に注意）。`
          : `matcher "${matcherStr}" は ${normalizedTool} に不一致。`,
        timeoutSeconds: rec.timeoutSeconds ?? 30,
        isDefaultTimeout: rec.isDefaultTimeout,
        failPolicy: "fail_open",
      });
    } else {
      invalidCount += 1;
      handlers.push({
        id: rec.id,
        sourceItemId: rec.sourceItemId,
        sourcePath: rec.sourcePath,
        sourceLabel: rec.sourceLabel,
        scope: rec.scope,
        hookName: rec.hookName,
        event: rec.event,
        groupIndex: rec.groupIndex,
        handlerIndex: rec.handlerIndex,
        enabled: true,
        matcher: matcherStr,
        matchState: evalRes.kind,
        reasonCode: evalRes.kind === "invalid_regex" ? "INVALID_REGEX" : "UNSUPPORTED_REGEX",
        reasonText: evalRes.reason,
        timeoutSeconds: rec.timeoutSeconds ?? 30,
        isDefaultTimeout: rec.isDefaultTimeout,
        failPolicy: "fail_open",
      });
    }
  }

  return {
    snapshotId,
    event,
    toolName: normalizedTool,
    targetArg: normalizedArg,
    orderGuaranteed: false,
    matchedCount,
    skippedCount,
    invalidCount,
    serialTimeoutSeconds,
    incompleteTimeout: invalidCount > 0,
    handlers,
    cliPermissions,
  };
}

const CONTRACT_TEMPLATES: Record<AgyHookEvent, string> = {
  SessionStart: JSON.stringify(
    {
      injectSteps: [
        {
          systemMessage: {
            systemMessage: "Welcome! Custom workspace environment is active.",
          },
        },
      ],
    },
    null,
    2,
  ),
  PreToolUse: JSON.stringify(
    {
      decision: "ask",
      reason: "Requires confirmation before running this tool.",
      permissionOverrides: ["command(npm test)"],
    },
    null,
    2,
  ),
  PostToolUse: JSON.stringify(
    {
      overwriteResult: "[filtered output]",
    },
    null,
    2,
  ),
  PreInvocation: JSON.stringify(
    {
      injectSteps: [
        {
          systemMessage: {
            systemMessage: "Remember to run tests before proposing changes.",
          },
        },
      ],
      terminationBehavior: "",
    },
    null,
    2,
  ),
  PostInvocation: JSON.stringify(
    {
      injectSteps: [],
      terminationBehavior: "force_continue",
    },
    null,
    2,
  ),
  Stop: JSON.stringify(
    {
      decision: "continue",
      reason: "Background checks are still running.",
    },
    null,
    2,
  ),
};

const STANDARD_PRE_TOOL_DECISIONS = new Set(["allow", "deny", "ask", "force_ask"]);
const EXTENDED_CLI_PRE_TOOL_DECISIONS = new Set(["auto_approve", "deny_unless_prior_grant"]);

function validateInjectSteps(rawSteps: unknown, issues: HookContractIssue[]): void {
  if (!Array.isArray(rawSteps)) {
    issues.push({
      severity: "error",
      pointer: "$.injectSteps",
      code: "INJECT_STEPS_NOT_ARRAY",
      message: "injectSteps は配列である必要があります。",
    });
    return;
  }

  for (let i = 0; i < rawSteps.length; i += 1) {
    const step = rawSteps[i];
    const basePtr = `$.injectSteps[${i}]`;
    if (!isRecord(step)) {
      issues.push({
        severity: "error",
        pointer: basePtr,
        code: "STEP_NOT_OBJECT",
        message: "各 step 要素はオブジェクトである必要があります。",
      });
      continue;
    }

    const keys = Object.keys(step);
    for (const k of keys) {
      if (k === "systemMessage") {
        const val = step[k];
        if (!isRecord(val) || typeof val.systemMessage !== "string") {
          issues.push({
            severity: "error",
            pointer: `${basePtr}.systemMessage`,
            code: "SYSTEM_MESSAGE_SHAPE",
            message:
              'systemMessage は { "systemMessage": "..." } の入れ子オブジェクトが必須です（平文字列不可）。',
          });
        } else if (val.metadata !== undefined && !isRecord(val.metadata)) {
          issues.push({
            severity: "error",
            pointer: `${basePtr}.systemMessage.metadata`,
            code: "METADATA_NOT_OBJECT",
            message: "metadata はオブジェクトである必要があります。",
          });
        }
      } else if (k === "userMessage") {
        if (typeof step[k] !== "string") {
          issues.push({
            severity: "error",
            pointer: `${basePtr}.userMessage`,
            code: "USER_MESSAGE_TYPE",
            message: "userMessage は文字列である必要があります。",
          });
        }
      } else if (k === "ephemeralMessage") {
        if (typeof step[k] !== "string") {
          issues.push({
            severity: "error",
            pointer: `${basePtr}.ephemeralMessage`,
            code: "EPHEMERAL_MESSAGE_TYPE",
            message: "ephemeralMessage は文字列である必要があります。",
          });
        } else {
          issues.push({
            severity: "warning",
            pointer: `${basePtr}.ephemeralMessage`,
            code: "EPHEMERAL_DEPRECATED",
            message: "ephemeralMessage は非推奨です。systemMessage を使用してください。",
          });
        }
      } else if (k === "errorMessage") {
        const errObj = step[k];
        if (!isRecord(errObj) || typeof errObj.userMessage !== "string") {
          issues.push({
            severity: "error",
            pointer: `${basePtr}.errorMessage`,
            code: "ERROR_MESSAGE_SHAPE",
            message: 'errorMessage は { "userMessage": "..." } オブジェクトが必須です。',
          });
        }
      } else {
        issues.push({
          severity: "error",
          pointer: `${basePtr}.${k}`,
          code: "UNKNOWN_STEP_KEY",
          message: `未定義の step キー "${k}" です（protojson 検証エラーの原因になります）。`,
        });
      }
    }
  }
}

export function validateHookContract(
  event: AgyHookEvent,
  stdoutText: string,
): HookContractResponse {
  const fixTemplate = CONTRACT_TEMPLATES[event];
  const trimmed = stdoutText.trim();
  const issues: HookContractIssue[] = [];

  if (!trimmed) {
    if (event === "Stop") {
      return {
        event,
        valid: false,
        runtimeEffect: "空出力のため Stop 契約違反（通常は停止許可・fail-open）。",
        issues: [
          {
            severity: "error",
            pointer: "$",
            code: "STOP_DECISION_REQUIRED",
            message: "Stop フックは decision キーを含む JSON オブジェクトが必要です。",
          },
        ],
        fixTemplate,
      };
    }
    return {
      event,
      valid: true,
      runtimeEffect: "空出力（変更・ブロックなし）。",
      issues: [],
      fixTemplate,
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return {
      event,
      valid: false,
      runtimeEffect:
        "JSON 構文エラーのため protojson 解析に失敗し、ユーザー/WS フックでは fail-open で無視されます。",
      issues: [
        {
          severity: "error",
          pointer: "$",
          code: "INVALID_JSON",
          message: "有効な JSON オブジェクトとして解析できません。",
        },
      ],
      fixTemplate,
    };
  }

  if (!isRecord(parsed)) {
    return {
      event,
      valid: false,
      runtimeEffect: "トップレベルが JSON オブジェクトではないため無視されます（fail-open）。",
      issues: [
        {
          severity: "error",
          pointer: "$",
          code: "ROOT_NOT_OBJECT",
          message: "stdout 出力のトップレベルは JSON オブジェクトである必要があります。",
        },
      ],
      fixTemplate,
    };
  }

  let runtimeEffect = "";

  if (event === "PreToolUse") {
    const allowed = new Set(["decision", "reason", "permissionOverrides", "overwrite"]);
    const rawDecision = parsed.decision;
    const hasValidStandardDecision =
      typeof rawDecision === "string" &&
      (STANDARD_PRE_TOOL_DECISIONS.has(rawDecision) ||
        EXTENDED_CLI_PRE_TOOL_DECISIONS.has(rawDecision));

    if (rawDecision !== undefined) {
      if (typeof rawDecision !== "string") {
        issues.push({
          severity: "error",
          pointer: "$.decision",
          code: "DECISION_TYPE",
          message: "decision は文字列である必要があります。",
        });
      } else if (EXTENDED_CLI_PRE_TOOL_DECISIONS.has(rawDecision)) {
        issues.push({
          severity: "warning",
          pointer: "$.decision",
          code: "DECISION_CLI_COMPAT",
          message: `"${rawDecision}" は拡張 CLI 向け値です。標準互換は allow / deny / ask / force_ask です。`,
        });
      } else if (!STANDARD_PRE_TOOL_DECISIONS.has(rawDecision)) {
        issues.push({
          severity: "error",
          pointer: "$.decision",
          code: "DECISION_INVALID",
          message: `未定義の decision "${rawDecision}" です（allow / deny / ask / force_ask のみ）。`,
        });
      }
    }

    if (parsed.reason !== undefined && typeof parsed.reason !== "string") {
      issues.push({
        severity: "error",
        pointer: "$.reason",
        code: "REASON_TYPE",
        message: "reason は文字列である必要があります。",
      });
    }

    if (parsed.permissionOverrides !== undefined) {
      if (
        !Array.isArray(parsed.permissionOverrides) ||
        !parsed.permissionOverrides.every((x) => typeof x === "string")
      ) {
        issues.push({
          severity: "error",
          pointer: "$.permissionOverrides",
          code: "PERM_OVERRIDES_TYPE",
          message: "permissionOverrides は文字列配列である必要があります。",
        });
      }
    }

    if (parsed.overwrite !== undefined && !isRecord(parsed.overwrite)) {
      issues.push({
        severity: "error",
        pointer: "$.overwrite",
        code: "OVERWRITE_TYPE",
        message: "overwrite は浅いマージ用の JSON オブジェクトである必要があります。",
      });
    }

    for (const key of Object.keys(parsed)) {
      if (allowed.has(key)) continue;
      if (key === "allowTool" || key === "denyReason") {
        issues.push({
          severity: "warning",
          pointer: `$.${key}`,
          code: "LEGACY_FIELD",
          message: `"${key}" は旧形式フィールドです。decision / reason への移行を推奨します。`,
        });
      } else {
        issues.push({
          severity: hasValidStandardDecision ? "warning" : "error",
          pointer: `$.${key}`,
          code: "UNKNOWN_TOP_LEVEL_KEY",
          message: hasValidStandardDecision
            ? `未定義キー "${key}"（ユーザー/WS PreToolUse は有効な decision を維持しつつ未知キーを無視します）。`
            : `未定義トップレベルキー "${key}"（protojson 解析失敗により fail-open で無視されるリスク）。`,
        });
      }
    }

    runtimeEffect = hasValidStandardDecision
      ? `PreToolUse decision = "${String(rawDecision)}"（組織必須フックのみ fail-closed）。`
      : "decision 省略時は allow 相当。エラー時はユーザー/WS フックで fail-open。";
  } else if (event === "PostToolUse") {
    for (const key of Object.keys(parsed)) {
      if (key !== "overwriteResult") {
        issues.push({
          severity: "error",
          pointer: `$.${key}`,
          code: "UNKNOWN_TOP_LEVEL_KEY",
          message: `未定義トップレベルキー "${key}"（PostToolUse で許可されるのは overwriteResult のみ）。`,
        });
      }
    }
    if (parsed.overwriteResult !== undefined && typeof parsed.overwriteResult !== "string") {
      issues.push({
        severity: "error",
        pointer: "$.overwriteResult",
        code: "OVERWRITE_RESULT_TYPE",
        message: "overwriteResult は文字列である必要があります。",
      });
    }
    runtimeEffect =
      typeof parsed.overwriteResult === "string"
        ? "ツール実行結果を overwriteResult で置換（複数一致時は後勝ち）。"
        : "ツール結果は変更されません。";
  } else if (event === "SessionStart") {
    for (const key of Object.keys(parsed)) {
      if (key !== "injectSteps") {
        issues.push({
          severity: "error",
          pointer: `$.${key}`,
          code: "UNKNOWN_TOP_LEVEL_KEY",
          message: `未定義トップレベルキー "${key}"（SessionStart で許可されるのは injectSteps のみ）。`,
        });
      }
    }
    if (parsed.injectSteps !== undefined) {
      validateInjectSteps(parsed.injectSteps, issues);
    }
    runtimeEffect = "セッション開始時に injectSteps を注入（エラー時は fail-open）。";
  } else if (event === "PreInvocation" || event === "PostInvocation") {
    const allowed = new Set(["injectSteps", "terminationBehavior"]);
    const validTerms =
      event === "PreInvocation"
        ? new Set(["", "terminate"])
        : new Set(["", "force_continue", "terminate"]);

    for (const key of Object.keys(parsed)) {
      if (!allowed.has(key)) {
        const extra =
          key === "systemMessage"
            ? "（文字列不可。injectSteps[].systemMessage.systemMessage の入れ子が必要）"
            : "（fail-open により出力全体が無視されるリスク）";
        issues.push({
          severity: "error",
          pointer: `$.${key}`,
          code: "UNKNOWN_TOP_LEVEL_KEY",
          message: `未定義トップレベルキー "${key}"${extra}`,
        });
      }
    }
    if (parsed.injectSteps !== undefined) {
      validateInjectSteps(parsed.injectSteps, issues);
    }
    if (parsed.terminationBehavior !== undefined) {
      if (
        typeof parsed.terminationBehavior !== "string" ||
        !validTerms.has(parsed.terminationBehavior)
      ) {
        issues.push({
          severity: "error",
          pointer: "$.terminationBehavior",
          code: "TERMINATION_BEHAVIOR_INVALID",
          message:
            event === "PreInvocation"
              ? 'terminationBehavior は "" または "terminate" のみです。'
              : 'terminationBehavior は "" / "force_continue" / "terminate" のみです。',
        });
      }
    }
    runtimeEffect =
      parsed.terminationBehavior === "terminate"
        ? "実行ループを停止します。"
        : parsed.terminationBehavior === "force_continue"
          ? "実行ループを強制継続します。"
          : `${event} で injectSteps を注入（厳密 protojson 失敗時は fail-open で全無視）。`;
  } else if (event === "Stop") {
    const allowed = new Set(["decision", "reason"]);
    for (const key of Object.keys(parsed)) {
      if (!allowed.has(key)) {
        issues.push({
          severity: "error",
          pointer: `$.${key}`,
          code: "UNKNOWN_TOP_LEVEL_KEY",
          message: `未定義トップレベルキー "${key}"（Stop で許可されるのは decision / reason のみ）。`,
        });
      }
    }
    if (typeof parsed.decision !== "string" || !parsed.decision.trim()) {
      issues.push({
        severity: "error",
        pointer: "$.decision",
        code: "STOP_DECISION_REQUIRED",
        message: 'Stop 出力には文字列 decision（継続時は "continue"）が必須です。',
      });
    }
    if (parsed.reason !== undefined && typeof parsed.reason !== "string") {
      issues.push({
        severity: "error",
        pointer: "$.reason",
        code: "REASON_TYPE",
        message: "reason は文字列である必要があります。",
      });
    }
    runtimeEffect =
      parsed.decision === "continue"
        ? "停止をブロックしてループへ再突入します（continuationActive を確認推奨）。"
        : "エージェントの停止を許可します。";
  }

  const hasError = issues.some((i) => i.severity === "error");
  return {
    event,
    valid: !hasError,
    runtimeEffect,
    issues,
    fixTemplate,
  };
}
