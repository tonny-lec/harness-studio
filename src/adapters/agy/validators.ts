import type { AgyHookEvent, HookMetadata, McpMetadata } from "../../core/types.js";
import { AGY_HOOK_EVENT_SET, AGY_MATCHER_EVENTS } from "./constants.js";
import { parseFrontmatter } from "./frontmatter.js";
import { utf8ByteLength } from "../../core/tokens.js";

function isRecord(val: unknown): val is Record<string, unknown> {
  return val !== null && typeof val === "object" && !Array.isArray(val);
}

export interface ValidationIssue {
  severity: "critical" | "warning" | "trim";
  code: string;
  title: string;
  summary: string;
  metricLabel?: string;
  fixGuide: string;
}

export interface SkillValidationResult {
  name: string;
  description: string;
  metadataTokensText: string;
  bodyBytes: number;
  issues: ValidationIssue[];
}

export function validateSkillMd(
  dirName: string,
  content: string,
  skillTrimBytes: number,
): SkillValidationResult {
  const fm = parseFrontmatter(content);
  const issues: ValidationIssue[] = [];
  const name = fm.fields.name ?? "";
  const description = fm.fields.description ?? "";
  const bodyBytes = utf8ByteLength(fm.body);

  if (!fm.hasFrontmatter || !name || !description) {
    issues.push({
      severity: "critical",
      code: "SKILL_MISSING_FRONTMATTER",
      title: "SKILL.md frontmatter 不足",
      summary: "SKILL.md には YAML frontmatter の name と description が必須です。",
      fixGuide:
        "先頭に ---\\nname: skill-name\\ndescription: いつ使うかを簡潔に記述\\n--- を追加してください。",
    });
  } else if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) {
    issues.push({
      severity: "warning",
      code: "SKILL_NAME_FORMAT",
      title: "Skill name 形式非推奨",
      summary: `name "${name}" は小文字ケバブケース（例: my-skill）を推奨します。`,
      fixGuide: "frontmatter の name を小文字とハイフンのみに統一してください。",
    });
  }

  if (bodyBytes > skillTrimBytes) {
    issues.push({
      severity: "trim",
      code: "SKILL_BODY_LARGE",
      title: "SKILL.md 本文分離推奨",
      summary: `本文が ${(bodyBytes / 1000).toFixed(1)} KB あります。参照資料を references/ へ分離するとコンテキスト効率が上がります。`,
      metricLabel: `${(bodyBytes / 1000).toFixed(1)} KB`,
      fixGuide:
        "詳細な手順表・リファレンスを references/ へ移動し、SKILL.md から相対リンクで参照してください。",
    });
  }

  return {
    name: name || dirName,
    description,
    metadataTokensText: `${name || dirName}: ${description}`,
    bodyBytes,
    issues,
  };
}

export interface RawParsedHookHandler {
  hookName: string;
  event: AgyHookEvent | "unknown";
  groupIndex: number;
  handlerIndex: number;
  enabled: boolean;
  matcher: string | null;
  timeoutSeconds: number | null;
  isDefaultTimeout: boolean;
  invalidReason?: { code: string; message: string };
  command?: never;
}

export interface HooksValidationResult {
  meta: HookMetadata;
  issues: ValidationIssue[];
  handlers: RawParsedHookHandler[];
}

function normalizeTimeout(rawTimeout: unknown): { seconds: number; isDefault: boolean } {
  if (rawTimeout === undefined) {
    return { seconds: 30, isDefault: true };
  }
  if (typeof rawTimeout === "number" && Number.isFinite(rawTimeout) && rawTimeout > 0) {
    return { seconds: Math.min(Math.round(rawTimeout), 3600), isDefault: false };
  }
  return { seconds: 30, isDefault: true };
}

export function validateHooksJson(content: string): HooksValidationResult {
  const issues: ValidationIssue[] = [];
  const handlers: RawParsedHookHandler[] = [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return {
      meta: { events: [], enabled: false, handlerCount: 0 },
      issues: [
        {
          severity: "critical",
          code: "HOOKS_INVALID_JSON",
          title: "hooks.json 構文エラー",
          summary: "JSON として解析できないため、全フックが無視されます。",
          fixGuide: "JSON のカンマ・括弧・引用符の構文エラーを修正してください。",
        },
      ],
      handlers: [
        {
          hookName: "(file)",
          event: "unknown",
          groupIndex: 0,
          handlerIndex: 0,
          enabled: false,
          matcher: null,
          timeoutSeconds: null,
          isDefaultTimeout: false,
          invalidReason: {
            code: "HOOKS_INVALID_JSON",
            message: "JSON として解析できないため、全フックが無視されます。",
          },
        },
      ],
    };
  }

  if (!isRecord(parsed)) {
    return {
      meta: { events: [], enabled: false, handlerCount: 0 },
      issues: [
        {
          severity: "critical",
          code: "HOOKS_ROOT_INVALID",
          title: "hooks.json 形式不正",
          summary: "トップレベルはフック名をキーとするオブジェクトである必要があります。",
          fixGuide: '{ "my-hook": { "PreToolUse": [...] } } の形式に修正してください。',
        },
      ],
      handlers: [
        {
          hookName: "(file)",
          event: "unknown",
          groupIndex: 0,
          handlerIndex: 0,
          enabled: false,
          matcher: null,
          timeoutSeconds: null,
          isDefaultTimeout: false,
          invalidReason: {
            code: "HOOKS_ROOT_INVALID",
            message: "トップレベルはフック名をキーとするオブジェクトである必要があります。",
          },
        },
      ],
    };
  }

  const eventsSeen = new Set<string>();
  let handlerCount = 0;
  let anyEnabled = false;

  for (const [hookName, rawSpec] of Object.entries(parsed)) {
    if (!isRecord(rawSpec)) {
      issues.push({
        severity: "critical",
        code: "HOOK_SPEC_INVALID",
        title: `フック定義不正 (${hookName})`,
        summary: `フック "${hookName}" の値がオブジェクトではありません。`,
        fixGuide: `"${hookName}" の値をイベントマップオブジェクトに修正してください。`,
      });
      handlers.push({
        hookName,
        event: "unknown",
        groupIndex: 0,
        handlerIndex: 0,
        enabled: false,
        matcher: null,
        timeoutSeconds: null,
        isDefaultTimeout: false,
        invalidReason: {
          code: "HOOK_SPEC_INVALID",
          message: `フック "${hookName}" の値がオブジェクトではありません。`,
        },
      });
      continue;
    }

    const enabled = rawSpec.enabled !== false;
    if (enabled) anyEnabled = true;

    for (const [key, value] of Object.entries(rawSpec)) {
      if (key === "enabled") continue;
      if (!AGY_HOOK_EVENT_SET.has(key)) {
        issues.push({
          severity: "critical",
          code: "HOOK_UNKNOWN_EVENT",
          title: `未対応イベント (${key})`,
          summary: `フック "${hookName}" のイベント "${key}" は Antigravity 非対応です。`,
          fixGuide:
            "SessionStart / PreToolUse / PostToolUse / PreInvocation / PostInvocation / Stop のいずれかを使用してください。",
        });
        handlers.push({
          hookName,
          event: "unknown",
          groupIndex: 0,
          handlerIndex: 0,
          enabled,
          matcher: null,
          timeoutSeconds: null,
          isDefaultTimeout: false,
          invalidReason: {
            code: "HOOK_UNKNOWN_EVENT",
            message: `イベント "${key}" は Antigravity 非対応です。`,
          },
        });
        continue;
      }

      const eventName = key as AgyHookEvent;
      eventsSeen.add(key);
      if (!Array.isArray(value)) {
        issues.push({
          severity: "critical",
          code: "HOOK_EVENT_NOT_ARRAY",
          title: `${key} は配列必須`,
          summary: `フック "${hookName}" の "${key}" が配列ではありません。`,
          fixGuide: `"${key}" を配列形式に修正してください。`,
        });
        handlers.push({
          hookName,
          event: eventName,
          groupIndex: 0,
          handlerIndex: 0,
          enabled,
          matcher: null,
          timeoutSeconds: null,
          isDefaultTimeout: false,
          invalidReason: {
            code: "HOOK_EVENT_NOT_ARRAY",
            message: `"${key}" が配列ではありません。`,
          },
        });
        continue;
      }

      if (AGY_MATCHER_EVENTS.has(key)) {
        for (let groupIndex = 0; groupIndex < value.length; groupIndex += 1) {
          const group = value[groupIndex];
          if (!isRecord(group) || !Array.isArray(group.hooks)) {
            issues.push({
              severity: "critical",
              code: "HOOK_MATCHER_WRAPPER_MISSING",
              title: `${key} matcher 構造不正`,
              summary: `${key} は { "matcher": "...", "hooks": [...] } の入れ子構造が必須です。`,
              fixGuide:
                '各要素を { "matcher": "run_command", "hooks": [{ "type": "command", "command": "..." }] } に修正してください。',
            });
            handlers.push({
              hookName,
              event: eventName,
              groupIndex,
              handlerIndex: 0,
              enabled,
              matcher: null,
              timeoutSeconds: null,
              isDefaultTimeout: false,
              invalidReason: {
                code: "HOOK_MATCHER_WRAPPER_MISSING",
                message: `${key} は { "matcher": "...", "hooks": [...] } の入れ子構造が必須です。`,
              },
            });
            continue;
          }
          const matcher = typeof group.matcher === "string" ? group.matcher : "";
          for (let handlerIndex = 0; handlerIndex < group.hooks.length; handlerIndex += 1) {
            const handler = group.hooks[handlerIndex];
            handlerCount += 1;
            const invalidReason = checkHookHandler(hookName, key, handler, issues);
            const timeout = isRecord(handler)
              ? normalizeTimeout(handler.timeout)
              : { seconds: 30, isDefault: true };
            handlers.push({
              hookName,
              event: eventName,
              groupIndex,
              handlerIndex,
              enabled,
              matcher,
              timeoutSeconds: invalidReason ? null : timeout.seconds,
              isDefaultTimeout: timeout.isDefault,
              invalidReason,
            });
          }
        }
      } else {
        for (let handlerIndex = 0; handlerIndex < value.length; handlerIndex += 1) {
          const handler = value[handlerIndex];
          handlerCount += 1;
          const invalidReason = checkHookHandler(hookName, key, handler, issues);
          const timeout = isRecord(handler)
            ? normalizeTimeout(handler.timeout)
            : { seconds: 30, isDefault: true };
          handlers.push({
            hookName,
            event: eventName,
            groupIndex: 0,
            handlerIndex,
            enabled,
            matcher: null,
            timeoutSeconds: invalidReason ? null : timeout.seconds,
            isDefaultTimeout: timeout.isDefault,
            invalidReason,
          });
        }
      }
    }
  }

  return {
    meta: {
      events: Array.from(eventsSeen),
      enabled: anyEnabled,
      handlerCount,
    },
    issues,
    handlers,
  };
}

function checkHookHandler(
  hookName: string,
  eventName: string,
  handler: unknown,
  issues: ValidationIssue[],
): { code: string; message: string } | undefined {
  if (!isRecord(handler)) {
    const message = `フック "${hookName}" のハンドラがオブジェクトではありません。`;
    issues.push({
      severity: "critical",
      code: "HOOK_HANDLER_INVALID",
      title: `${eventName} handler 不正`,
      summary: message,
      fixGuide: '{ "type": "command", "command": "./scripts/check.sh" } 形式に修正してください。',
    });
    return { code: "HOOK_HANDLER_INVALID", message };
  }
  if (handler.type !== undefined && handler.type !== "command") {
    const message = 'Antigravity の hooks.json は現在 type: "command" のみ対応です。';
    issues.push({
      severity: "critical",
      code: "HOOK_UNSUPPORTED_TYPE",
      title: `未対応 hook type (${String(handler.type)})`,
      summary: message,
      fixGuide: 'type を "command" に変更し、実行コマンドを指定してください。',
    });
    return { code: "HOOK_UNSUPPORTED_TYPE", message };
  }
  if (typeof handler.command !== "string" || handler.command.trim().length === 0) {
    const message = `フック "${hookName}" に有効な command 文字列がありません。`;
    issues.push({
      severity: "critical",
      code: "HOOK_MISSING_COMMAND",
      title: `${eventName} command 未指定`,
      summary: message,
      fixGuide: "空でない command 文字列を設定してください。",
    });
    return { code: "HOOK_MISSING_COMMAND", message };
  }
  return undefined;
}

export type SanitizedMcpPreview =
  | {
      server: string;
      transport: "stdio";
      command: string;
      argsCount: number;
      envKeys: string[];
      env?: never;
      headers?: never;
      url?: never;
      serverUrl?: never;
    }
  | {
      server: string;
      transport: "streamable_http" | "legacy_sse";
      endpointHost: string;
      headerKeys: string[];
      envKeys: string[];
      env?: never;
      headers?: never;
      url?: never;
      serverUrl?: never;
    }
  | {
      server: string;
      transport: "invalid";
      envKeys: string[];
      env?: never;
      headers?: never;
      url?: never;
      serverUrl?: never;
    }
  | {
      name: string;
      status: "invalid_definition";
      env?: never;
      headers?: never;
      url?: never;
      serverUrl?: never;
    };

export interface ParsedMcpServer {
  name: string;
  meta: McpMetadata;
  sanitizedPreview: SanitizedMcpPreview;
  issues: ValidationIssue[];
}

export interface McpValidationResult {
  servers: ParsedMcpServer[];
  fileIssues: ValidationIssue[];
}

function extractSafeHost(rawUrl: string): { host?: string; isLegacySse: boolean } {
  try {
    const parsed = new URL(rawUrl);
    return {
      host: parsed.host,
      isLegacySse: parsed.pathname.endsWith("/sse") || parsed.pathname === "/sse",
    };
  } catch {
    return { isLegacySse: rawUrl.includes("/sse") };
  }
}

/**
 * Parses mcp_config.json without ever retaining raw `env` values, auth headers, or URL credentials.
 */
export function validateMcpConfig(content: string): McpValidationResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return {
      servers: [],
      fileIssues: [
        {
          severity: "critical",
          code: "MCP_INVALID_JSON",
          title: "mcp_config.json 構文エラー",
          summary: "JSON として解析できないため MCP サーバーが読み込まれません。",
          fixGuide: "mcp_config.json の構文エラーを修正してください。",
        },
      ],
    };
  }

  if (!isRecord(parsed) || !isRecord(parsed.mcpServers)) {
    return {
      servers: [],
      fileIssues: [
        {
          severity: "warning",
          code: "MCP_NO_SERVERS_MAP",
          title: "mcpServers キー欠落",
          summary: "mcp_config.json に mcpServers オブジェクトがありません。",
          fixGuide: '{ "mcpServers": { ... } } の形式を確認してください。',
        },
      ],
    };
  }

  const servers: ParsedMcpServer[] = [];
  for (const [name, raw] of Object.entries(parsed.mcpServers)) {
    const issues: ValidationIssue[] = [];
    if (!isRecord(raw)) {
      servers.push({
        name,
        meta: { transport: "invalid", envKeys: [] },
        sanitizedPreview: { name, status: "invalid_definition" },
        issues: [
          {
            severity: "critical",
            code: "MCP_SERVER_INVALID",
            title: `MCP 定義不正 (${name})`,
            summary: `サーバー "${name}" の設定がオブジェクトではありません。`,
            fixGuide:
              "command (Stdio) または url (Streamable HTTP) を持つオブジェクトへ修正してください。",
          },
        ],
      });
      continue;
    }

    const envKeys = isRecord(raw.env) ? Object.keys(raw.env).sort() : [];
    const headerKeys = isRecord(raw.headers) ? Object.keys(raw.headers).sort() : [];

    if (typeof raw.command === "string" && raw.command.trim().length > 0) {
      servers.push({
        name,
        meta: { transport: "stdio", envKeys },
        sanitizedPreview: {
          server: name,
          transport: "stdio",
          command: raw.command.split(/[\\/]/).pop() ?? raw.command,
          argsCount: Array.isArray(raw.args) ? raw.args.length : 0,
          envKeys,
        },
        issues,
      });
      continue;
    }

    const rawUrl =
      typeof raw.url === "string"
        ? raw.url
        : typeof raw.serverUrl === "string"
          ? raw.serverUrl
          : "";

    if (rawUrl.length > 0) {
      const { host, isLegacySse } = extractSafeHost(rawUrl);
      if (isLegacySse) {
        issues.push({
          severity: "critical",
          code: "MCP_LEGACY_SSE",
          title: `旧 HTTP+SSE 非対応 (${name})`,
          summary: `サーバー "${name}" が旧 /sse トランスポートを指定しています。`,
          fixGuide:
            "Streamable HTTP (/mcp) エンドポイントへ変更するか、mcp-remote 等の Stdio ブリッジを使用してください。",
        });
      }
      servers.push({
        name,
        meta: {
          transport: isLegacySse ? "legacy_sse" : "streamable_http",
          envKeys,
          endpointHost: host,
        },
        sanitizedPreview: {
          server: name,
          transport: isLegacySse ? "legacy_sse" : "streamable_http",
          endpointHost: host ?? "(invalid-url)",
          headerKeys,
          envKeys,
        },
        issues,
      });
      continue;
    }

    issues.push({
      severity: "critical",
      code: "MCP_MISSING_TRANSPORT",
      title: `MCP transport 未定義 (${name})`,
      summary: `サーバー "${name}" に command も url も定義されていません。`,
      fixGuide: "Stdio なら command、Streamable HTTP なら url を設定してください。",
    });
    servers.push({
      name,
      meta: { transport: "invalid", envKeys },
      sanitizedPreview: { server: name, transport: "invalid", envKeys },
      issues,
    });
  }

  return { servers, fileIssues: [] };
}
