import type {
  AgyHookEvent,
  CliPermissionsEvaluation,
  HarnessSnapshot,
  HookContractResponse,
  HookDryRunResponse,
  HookHandlerDryRun,
  McpSchemaCostResponse,
} from "../core/types.js";

export const DEMO_SNAPSHOT: HarnessSnapshot = {
  schemaVersion: 1,
  snapshotId: "snap_demo_v1",
  adapterId: "agy",
  generatedAt: "2026-12-19T00:00:00.000Z",
  repoName: "harness-studio",
  targetCwd: "src/adapters/agy",
  availableCwds: [".", "src", "src/adapters/agy", "src/core"],
  includeGlobal: true,
  globalAvailable: true,
  coverage: {
    status: "partial",
    blockedCount: 1,
    notes: ["rules.json: ~/shared-org/security.md (許可ルート外のためブロック)"],
  },
  budget: {
    capTokens: 20_000,
    estimatedUsedTokens: 8_750,
    utilizationPercent: 44,
    precision: "estimated",
    estimator: "bpe-o200k_base",
    segments: [
      {
        itemId: "demo_arch",
        label: "architecture.md",
        scope: "workspace",
        estimatedTokens: 5_900,
        disposition: "inline",
      },
      {
        itemId: "demo_global_agents",
        label: "global/AGENTS.md",
        scope: "global",
        estimatedTokens: 1_320,
        disposition: "inline",
      },
      {
        itemId: "demo_agents",
        label: "AGENTS.md",
        scope: "workspace",
        estimatedTokens: 920,
        disposition: "inline",
      },
      {
        itemId: "demo_gemini",
        label: "GEMINI.md",
        scope: "workspace",
        estimatedTokens: 610,
        disposition: "inline",
      },
      {
        itemId: "demo_legacy",
        label: "legacy-style.md",
        scope: "workspace",
        estimatedTokens: 1_420,
        disposition: "pointer_demoted",
      },
    ],
  },
  items: [
    {
      id: "demo_agents",
      category: "rule",
      name: "AGENTS.md",
      shortPath: "AGENTS.md",
      displayPath: "AGENTS.md",
      scope: "workspace",
      status: "loaded",
      disclosure: "always_on",
      bytes: 3_420,
      expandedBytes: 3_420,
      capBytes: 24_000,
      truncated: false,
      truncatedBytes: 0,
      estimatedTokens: 920,
      budgetDisposition: "inline",
      precedenceLane: [
        { layer: "workspace", state: "active" },
        { layer: "declared_workspace", state: "absent" },
        { layer: "global", state: "absent" },
        { layer: "builtin", state: "absent" },
      ],
      resolutionReason: "CWD 階層探索 (.) で検出。常時適用。",
      includeSegments: [
        {
          label: "root",
          rawPath: "AGENTS.md",
          displayPath: "AGENTS.md",
          bytes: 3_420,
          status: "included",
          depth: 0,
        },
      ],
      hasRawContent: true,
      diagnosticIds: ["d_fm"],
    },
    {
      id: "demo_arch",
      category: "rule",
      name: "architecture.md",
      shortPath: "architecture.md",
      displayPath: ".agents/rules/architecture.md",
      scope: "workspace",
      status: "loaded",
      disclosure: "always_on",
      bytes: 8_210,
      expandedBytes: 26_410,
      capBytes: 24_000,
      truncated: true,
      truncatedBytes: 2_410,
      estimatedTokens: 5_900,
      budgetDisposition: "inline",
      precedenceLane: [
        { layer: "workspace", state: "active" },
        { layer: "declared_workspace", state: "absent" },
        { layer: "global", state: "absent" },
        { layer: "builtin", state: "absent" },
      ],
      resolutionReason:
        "@[label](path) 展開後 26,410 B で上限 24,000 B を超過し、末尾 2,410 B が行境界で切り詰められます。",
      includeSegments: [
        {
          label: "root",
          rawPath: ".agents/rules/architecture.md",
          displayPath: ".agents/rules/architecture.md",
          bytes: 8_210,
          status: "included",
          depth: 0,
        },
        {
          label: "api-contracts",
          rawPath: "./docs/api.md",
          displayPath: ".agents/rules/docs/api.md",
          bytes: 18_200,
          status: "included",
          depth: 1,
        },
        {
          label: "org-security",
          rawPath: "~/shared-org/security.md",
          displayPath: "~/shared-org/security.md",
          bytes: 0,
          status: "blocked",
          depth: 1,
        },
      ],
      hasRawContent: true,
      diagnosticIds: ["d_cap", "d_budget"],
    },
    {
      id: "demo_gemini",
      category: "rule",
      name: "GEMINI.md",
      shortPath: "GEMINI.md",
      displayPath: "src/adapters/agy/GEMINI.md",
      scope: "workspace",
      status: "loaded",
      disclosure: "always_on",
      bytes: 2_180,
      expandedBytes: 2_180,
      capBytes: 24_000,
      truncated: false,
      truncatedBytes: 0,
      estimatedTokens: 610,
      budgetDisposition: "inline",
      precedenceLane: [
        { layer: "workspace", state: "active" },
        { layer: "declared_workspace", state: "absent" },
        { layer: "global", state: "absent" },
        { layer: "builtin", state: "absent" },
      ],
      resolutionReason: "CWD 階層探索 (src/adapters/agy) で検出。",
      includeSegments: [
        {
          label: "root",
          rawPath: "src/adapters/agy/GEMINI.md",
          displayPath: "src/adapters/agy/GEMINI.md",
          bytes: 2_180,
          status: "included",
          depth: 0,
        },
      ],
      hasRawContent: true,
      diagnosticIds: [],
    },
    {
      id: "demo_global_agents",
      category: "rule",
      name: "global/AGENTS.md",
      shortPath: "global/AGENTS.md",
      displayPath: "~/.gemini/config/AGENTS.md",
      scope: "global",
      status: "loaded",
      disclosure: "always_on",
      bytes: 4_860,
      expandedBytes: 4_860,
      capBytes: 24_000,
      truncated: false,
      truncatedBytes: 0,
      estimatedTokens: 1_320,
      budgetDisposition: "inline",
      precedenceLane: [
        { layer: "workspace", state: "absent" },
        { layer: "declared_workspace", state: "absent" },
        { layer: "global", state: "active" },
        { layer: "builtin", state: "absent" },
      ],
      resolutionReason: "Global (~/.gemini/config) から検出。",
      includeSegments: [
        {
          label: "root",
          rawPath: "~/.gemini/config/AGENTS.md",
          displayPath: "~/.gemini/config/AGENTS.md",
          bytes: 4_860,
          status: "included",
          depth: 0,
        },
      ],
      hasRawContent: true,
      diagnosticIds: [],
    },
    {
      id: "demo_legacy",
      category: "rule",
      name: "legacy-style.md",
      shortPath: "legacy-style.md",
      displayPath: ".agents/rules/legacy-style.md",
      scope: "workspace",
      status: "pointer_demoted",
      disclosure: "always_on",
      bytes: 5_120,
      expandedBytes: 5_120,
      capBytes: 24_000,
      truncated: false,
      truncatedBytes: 0,
      estimatedTokens: 1_420,
      budgetDisposition: "pointer_demoted",
      precedenceLane: [
        { layer: "workspace", state: "active" },
        { layer: "declared_workspace", state: "absent" },
        { layer: "global", state: "absent" },
        { layer: "builtin", state: "absent" },
      ],
      resolutionReason: "予算超過のためポインタ参照へ降格（推定）。",
      includeSegments: [],
      hasRawContent: true,
      diagnosticIds: [],
    },
    {
      id: "demo_sec_blocked",
      category: "rule",
      name: "security.md",
      shortPath: "security.md",
      displayPath: "~/shared-org/security.md",
      scope: "declared_workspace",
      status: "blocked",
      disclosure: "always_on",
      bytes: null,
      expandedBytes: null,
      capBytes: 24_000,
      truncated: false,
      truncatedBytes: 0,
      estimatedTokens: null,
      budgetDisposition: "not_applicable",
      precedenceLane: [
        { layer: "workspace", state: "absent" },
        { layer: "declared_workspace", state: "blocked" },
        { layer: "global", state: "absent" },
        { layer: "builtin", state: "absent" },
      ],
      resolutionReason: "許可ルート外への参照のためブロックしました: ~/shared-org/security.md",
      includeSegments: [],
      hasRawContent: false,
      diagnosticIds: [],
    },
    {
      id: "demo_claude",
      category: "coexisting",
      name: "CLAUDE.md",
      shortPath: "CLAUDE.md",
      displayPath: "CLAUDE.md",
      scope: "coexisting",
      status: "coexisting",
      disclosure: "reference_only",
      bytes: 1_940,
      expandedBytes: 1_940,
      capBytes: null,
      truncated: false,
      truncatedBytes: 0,
      estimatedTokens: null,
      budgetDisposition: "not_applicable",
      precedenceLane: [
        { layer: "workspace", state: "absent" },
        { layer: "declared_workspace", state: "absent" },
        { layer: "global", state: "absent" },
        { layer: "builtin", state: "absent" },
      ],
      resolutionReason: "Claude Code 向けの併存ファイルです。",
      includeSegments: [],
      hasRawContent: true,
      diagnosticIds: [],
    },
    {
      id: "demo_skill_deploy",
      category: "skill",
      name: "deploy-runbook",
      shortPath: "deploy-runbook",
      displayPath: ".agents/skills/deploy-runbook/SKILL.md",
      scope: "workspace",
      status: "loaded",
      disclosure: "metadata_only",
      bytes: 9_400,
      expandedBytes: 9_400,
      capBytes: null,
      truncated: false,
      truncatedBytes: 0,
      estimatedTokens: 85,
      budgetDisposition: "exempt",
      precedenceLane: [
        { layer: "workspace", state: "active" },
        { layer: "declared_workspace", state: "absent" },
        { layer: "global", state: "absent" },
        { layer: "builtin", state: "absent" },
      ],
      resolutionReason: "起動時は name + description のみ注入。",
      includeSegments: [],
      hasRawContent: true,
      diagnosticIds: ["d_trim"],
    },
    {
      id: "demo_skill_audit",
      category: "skill",
      name: "prompt-audit",
      shortPath: "prompt-audit",
      displayPath: "~/.gemini/config/skills/prompt-audit/SKILL.md",
      scope: "global",
      status: "loaded",
      disclosure: "metadata_only",
      bytes: 2_800,
      expandedBytes: 2_800,
      capBytes: null,
      truncated: false,
      truncatedBytes: 0,
      estimatedTokens: 70,
      budgetDisposition: "exempt",
      precedenceLane: [
        { layer: "workspace", state: "absent" },
        { layer: "declared_workspace", state: "absent" },
        { layer: "global", state: "active" },
        { layer: "builtin", state: "absent" },
      ],
      resolutionReason: "Global Skill（Metadata Only）。",
      includeSegments: [],
      hasRawContent: true,
      diagnosticIds: [],
    },
    {
      id: "demo_plugin_checks",
      category: "plugin",
      name: "team-checks",
      shortPath: "team-checks",
      displayPath: ".agents/plugins/team-checks/plugin.json",
      scope: "workspace",
      status: "error",
      disclosure: "reference_only",
      bytes: 120,
      expandedBytes: 120,
      capBytes: null,
      truncated: false,
      truncatedBytes: 0,
      estimatedTokens: null,
      budgetDisposition: "not_applicable",
      precedenceLane: [
        { layer: "workspace", state: "active" },
        { layer: "declared_workspace", state: "absent" },
        { layer: "global", state: "absent" },
        { layer: "builtin", state: "absent" },
      ],
      resolutionReason: "hooks/hooks.json はネイティブプラグインで無視されます。",
      includeSegments: [],
      hasRawContent: true,
      diagnosticIds: ["d_plugin_hooks"],
    },
    {
      id: "demo_plugin_unused",
      category: "plugin",
      name: "unused-kit",
      shortPath: "unused-kit",
      displayPath: "~/.gemini/config/plugins/unused-kit/plugin.json",
      scope: "global",
      status: "disabled",
      disclosure: "reference_only",
      bytes: 90,
      expandedBytes: 90,
      capBytes: null,
      truncated: false,
      truncatedBytes: 0,
      estimatedTokens: null,
      budgetDisposition: "not_applicable",
      precedenceLane: [
        { layer: "workspace", state: "absent" },
        { layer: "declared_workspace", state: "absent" },
        { layer: "global", state: "disabled" },
        { layer: "builtin", state: "absent" },
      ],
      resolutionReason: "config.json で無効化されています。",
      includeSegments: [],
      hasRawContent: true,
      diagnosticIds: [],
    },
    {
      id: "demo_hooks",
      category: "hook",
      name: "hooks.json",
      shortPath: "hooks.json",
      displayPath: ".agents/hooks.json",
      scope: "workspace",
      status: "loaded",
      disclosure: "lifecycle",
      bytes: 640,
      expandedBytes: 640,
      capBytes: null,
      truncated: false,
      truncatedBytes: 0,
      estimatedTokens: null,
      budgetDisposition: "not_applicable",
      precedenceLane: [
        { layer: "workspace", state: "active" },
        { layer: "declared_workspace", state: "absent" },
        { layer: "global", state: "absent" },
        { layer: "builtin", state: "absent" },
      ],
      resolutionReason: "イベント: PreToolUse, PostToolUse, Stop (ハンドラ 3 件)。",
      includeSegments: [],
      hookMeta: {
        events: ["PreToolUse", "PostToolUse", "Stop"],
        enabled: true,
        handlerCount: 3,
      },
      hasRawContent: true,
      diagnosticIds: [],
    },
    {
      id: "demo_mcp_sqlite",
      category: "mcp",
      name: "sqlite-local",
      shortPath: "sqlite-local",
      displayPath: "~/.gemini/config/mcp_config.json#sqlite-local",
      scope: "global",
      status: "loaded",
      disclosure: "transport",
      bytes: null,
      expandedBytes: null,
      capBytes: null,
      truncated: false,
      truncatedBytes: 0,
      estimatedTokens: null,
      budgetDisposition: "exempt",
      precedenceLane: [
        { layer: "workspace", state: "absent" },
        { layer: "declared_workspace", state: "absent" },
        { layer: "global", state: "active" },
        { layer: "builtin", state: "absent" },
      ],
      resolutionReason: "Transport: stdio。env 値は非表示（キー名のみ表示）。",
      includeSegments: [],
      mcpMeta: { transport: "stdio", envKeys: ["DB_READONLY"] },
      hasRawContent: true,
      diagnosticIds: [],
    },
    {
      id: "demo_mcp_http",
      category: "mcp",
      name: "remote-docs",
      shortPath: "remote-docs",
      displayPath: "~/.gemini/config/mcp_config.json#remote-docs",
      scope: "global",
      status: "loaded",
      disclosure: "transport",
      bytes: null,
      expandedBytes: null,
      capBytes: null,
      truncated: false,
      truncatedBytes: 0,
      estimatedTokens: null,
      budgetDisposition: "exempt",
      precedenceLane: [
        { layer: "workspace", state: "absent" },
        { layer: "declared_workspace", state: "absent" },
        { layer: "global", state: "active" },
        { layer: "builtin", state: "absent" },
      ],
      resolutionReason: "Transport: streamable_http (mcp.example.com)。",
      includeSegments: [],
      mcpMeta: { transport: "streamable_http", envKeys: [], endpointHost: "mcp.example.com" },
      hasRawContent: true,
      diagnosticIds: [],
    },
    {
      id: "demo_mcp_sse",
      category: "mcp",
      name: "legacy-sse-tool",
      shortPath: "legacy-sse-tool",
      displayPath: "~/.gemini/config/mcp_config.json#legacy-sse-tool",
      scope: "global",
      status: "error",
      disclosure: "transport",
      bytes: null,
      expandedBytes: null,
      capBytes: null,
      truncated: false,
      truncatedBytes: 0,
      estimatedTokens: null,
      budgetDisposition: "exempt",
      precedenceLane: [
        { layer: "workspace", state: "absent" },
        { layer: "declared_workspace", state: "absent" },
        { layer: "global", state: "active" },
        { layer: "builtin", state: "absent" },
      ],
      resolutionReason: "旧 HTTP+SSE (/sse) は Antigravity 非対応です。",
      includeSegments: [],
      mcpMeta: { transport: "legacy_sse", envKeys: [], endpointHost: "legacy.example.com" },
      hasRawContent: true,
      diagnosticIds: [],
    },
  ],
  diagnostics: [
    {
      id: "d_plugin_hooks",
      severity: "critical",
      precision: "verified",
      code: "PLUGIN_HOOKS_MISPLACED",
      title: "hooks.json 配置誤り",
      summary:
        "ネイティブプラグイン直下の hooks.json が必須のため、hooks/hooks.json は無視されます。",
      targetPath: ".agents/plugins/team-checks/hooks/hooks.json",
      itemId: "demo_plugin_checks",
      fixGuide:
        "mv .agents/plugins/team-checks/hooks/hooks.json .agents/plugins/team-checks/hooks.json",
    },
    {
      id: "d_cap",
      severity: "critical",
      precision: "verified",
      code: "RULE_CAP_EXCEEDED",
      title: "24 KB 上限超過（切り詰め）",
      summary: "展開後 26,410 B で上限 24,000 B を超過しています。",
      targetPath: ".agents/rules/architecture.md",
      itemId: "demo_arch",
      metricLabel: "26,410 / 24,000 B",
      fixGuide: "docs/api.md の契約表を分割するか、model_decision ルールへ分離してください。",
    },
    {
      id: "d_budget",
      severity: "warning",
      precision: "estimated",
      code: "RULES_BUDGET_HIGH",
      title: "常時ルール予算 44% (Demo)",
      summary: "Always-On ルールの BPE 推定合計が 8,750 / 20,000 est. tokens です。",
      targetPath: "Always-On",
      itemId: "demo_arch",
      metricLabel: "8,750 / 20,000",
      fixGuide: "作業固有の長文手順を .agents/skills/ へ切り出してください。",
    },
    {
      id: "d_fm",
      severity: "warning",
      precision: "verified",
      code: "STANDALONE_FRONTMATTER",
      title: "YAML frontmatter ノイズ",
      summary: "単体 AGENTS.md の frontmatter は条件分岐に使われません。",
      targetPath: "AGENTS.md:1",
      itemId: "demo_agents",
      fixGuide: "AGENTS.md 先頭の YAML frontmatter ブロックを削除してください。",
    },
    {
      id: "d_trim",
      severity: "trim",
      precision: "verified",
      code: "SKILL_BODY_LARGE",
      title: "SKILL.md 本文分離推奨",
      summary: "本文 9.4 KB。参照テーブルを references/ へ分離することを推奨します。",
      targetPath: "deploy-runbook/SKILL.md",
      itemId: "demo_skill_deploy",
      metricLabel: "9.4 KB",
      fixGuide: "詳細テーブルを references/ へ移し、SKILL.md から相対リンクで参照してください。",
    },
  ],
};

export const DEMO_CONTENT: Record<string, string> = {
  demo_arch: `# Architecture Rules (agy adapter)\n- Keep all adapter interfaces pure & deterministic.\n- Never embed raw MCP secrets in snapshots.\n@[api-contracts](./docs/api.md)\n# --- [TRUNCATED AT 24,000 B LINE BOUNDARY] ---`,
  demo_agents: `---\nname: root-agents\n---\n# Workspace Rules\nRun npm test before committing.`,
  demo_mcp_sqlite: JSON.stringify(
    { server: "sqlite-local", transport: "stdio", envKeys: ["DB_READONLY"] },
    null,
    2,
  ),
};

export const DEMO_CONTRACT_INVALID = JSON.stringify(
  {
    additionalContext: "check tests",
    systemMessage: "flat string",
  },
  null,
  2,
);

export const DEMO_CONTRACT_VALID: Record<AgyHookEvent, string> = {
  SessionStart: JSON.stringify(
    { injectSteps: [{ systemMessage: { systemMessage: "Session initialized." } }] },
    null,
    2,
  ),
  PreToolUse: JSON.stringify(
    {
      decision: "ask",
      reason: "Requires confirmation.",
      permissionOverrides: ["command(npm test)"],
    },
    null,
    2,
  ),
  PostToolUse: JSON.stringify({ overwriteResult: "[redacted]" }, null, 2),
  PreInvocation: JSON.stringify(
    {
      injectSteps: [{ systemMessage: { systemMessage: "Run tests before finishing." } }],
      terminationBehavior: "",
    },
    null,
    2,
  ),
  PostInvocation: JSON.stringify(
    { injectSteps: [], terminationBehavior: "force_continue" },
    null,
    2,
  ),
  Stop: JSON.stringify({ decision: "continue", reason: "Checks are still running." }, null, 2),
};

export const DEMO_MCP_TOOLS_LIST = {
  nextCursor: "cursor_page_2",
  tools: [
    {
      name: "search_documents",
      description:
        "Full-text semantic search across indexed repository and architecture documentation.",
      inputSchema: {
        type: "object",
        properties: {
          query: { type: "string" },
          collections: { type: "array", items: { type: "string" } },
          limit: { type: "number" },
          offset: { type: "number" },
          filters: { type: "object" },
          sortBy: { type: "string" },
          includeSnippets: { type: "boolean" },
          highlight: { type: "boolean" },
        },
        required: ["query"],
      },
    },
    {
      name: "query_analytics",
      description: "Run read-only analytical aggregations over workspace telemetry events.",
      inputSchema: {
        type: "object",
        properties: {
          metric: { type: "string" },
          window: { type: "string" },
          groupBy: { type: "array", items: { type: "string" } },
          filters: { type: "object" },
          limit: { type: "number" },
        },
        required: ["metric"],
      },
    },
    {
      name: "bulk_export",
      description: "Export matching document bundles into a structured JSON archive payload.",
      inputSchema: {
        type: "object",
        properties: {
          ids: { type: "array", items: { type: "string" } },
          format: { type: "string" },
          includeMetadata: { type: "boolean" },
        },
        required: ["ids"],
      },
    },
    {
      name: "get_document",
      description: "Fetch a single document record by identifier.",
      inputSchema: {
        type: "object",
        properties: { id: { type: "string" }, version: { type: "string" } },
        required: ["id"],
      },
    },
    {
      name: "list_collections",
      description: "List available documentation collections.",
      inputSchema: { type: "object", properties: { prefix: { type: "string" } } },
    },
    {
      name: "health_check",
      description: "Verify server readiness.",
      inputSchema: { type: "object", properties: {} },
    },
  ],
};

function demoRoughTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 3.6));
}

export function buildDemoHookDryRun(params: {
  snapshotId: string;
  event: AgyHookEvent;
  toolName: string;
  targetArg: string;
  includeCliPermissions: boolean;
}): HookDryRunResponse {
  const { snapshotId, event, toolName, targetArg, includeCliPermissions } = params;
  const handlers: HookHandlerDryRun[] = [
    {
      id: "demo_h_ws_safety",
      sourceItemId: "demo_hooks",
      sourcePath: ".agents/hooks.json",
      sourceLabel: "Workspace (.agents/hooks.json)",
      scope: "workspace",
      hookName: "safety-gate",
      event,
      groupIndex: 0,
      handlerIndex: 0,
      enabled: true,
      matcher: event === "PreToolUse" || event === "PostToolUse" ? "run_command|view_file" : null,
      matchState:
        event === "PreToolUse" || event === "PostToolUse"
          ? toolName === "run_command" || toolName === "view_file"
            ? "matched"
            : "skipped"
          : "matched",
      matchSpan:
        toolName === "run_command" || toolName === "view_file"
          ? { start: 0, end: toolName.length }
          : undefined,
      reasonCode: "DEMO_STATIC",
      reasonText:
        event === "PreToolUse" || event === "PostToolUse"
          ? `matcher "run_command|view_file" を ${toolName} に対して静的評価。`
          : `${event} は matcher 非対応のため全実行時に起動します。`,
      timeoutSeconds: 10,
      isDefaultTimeout: false,
      failPolicy: "fail_open",
    },
    {
      id: "demo_h_global_audit",
      sourceItemId: "demo_hooks",
      sourcePath: "~/.gemini/config/hooks.json",
      sourceLabel: "Global (~/.gemini/config/hooks.json)",
      scope: "global",
      hookName: "audit-logger",
      event,
      groupIndex: 0,
      handlerIndex: 0,
      enabled: true,
      matcher: event === "PreToolUse" || event === "PostToolUse" ? "*" : null,
      matchState: "matched",
      matchSpan: { start: 0, end: toolName.length },
      reasonCode: "MATCHER_WILDCARD",
      reasonText:
        event === "PreToolUse" || event === "PostToolUse"
          ? `ワイルドカード "*" が ${toolName} に一致。`
          : `${event} は全実行時に起動します。`,
      timeoutSeconds: 30,
      isDefaultTimeout: true,
      failPolicy: "fail_open",
    },
    {
      id: "demo_h_disabled",
      sourceItemId: "demo_hooks",
      sourcePath: ".agents/hooks.json",
      sourceLabel: "Workspace (.agents/hooks.json)",
      scope: "workspace",
      hookName: "legacy-notify",
      event,
      groupIndex: 1,
      handlerIndex: 0,
      enabled: false,
      matcher: event === "PreToolUse" || event === "PostToolUse" ? "edit_file" : null,
      matchState: "disabled",
      reasonCode: "HOOK_DISABLED",
      reasonText: "enabled: false により無効化されています。",
      timeoutSeconds: 30,
      isDefaultTimeout: true,
      failPolicy: "fail_open",
    },
    {
      id: "demo_h_misplaced",
      sourceItemId: "demo_plugin_checks",
      sourcePath: ".agents/plugins/team-checks/hooks/hooks.json",
      sourceLabel: "Plugin (team-checks)",
      scope: "workspace",
      hookName: "team-checks",
      event: "unknown",
      groupIndex: 0,
      handlerIndex: 0,
      enabled: false,
      matcher: null,
      matchState: "misplaced",
      reasonCode: "PLUGIN_HOOKS_MISPLACED",
      reasonText:
        "hooks/hooks.json が配置されていますが、ネイティブプラグイン直下の hooks.json のみ読み込まれます。",
      timeoutSeconds: null,
      isDefaultTimeout: false,
      failPolicy: "fail_open",
    },
  ];

  const matched = handlers.filter((h) => h.matchState === "matched");
  const skipped = handlers.filter((h) => h.matchState === "skipped" || h.matchState === "disabled");
  const invalid = handlers.filter((h) => h.matchState === "misplaced");
  const serialTimeoutSeconds = matched.reduce((sum, h) => sum + (h.timeoutSeconds ?? 30), 0);

  const cliPermissions: CliPermissionsEvaluation = !includeCliPermissions
    ? {
        evaluated: false,
        sourcePath: "~/.gemini/antigravity-cli/settings.json",
        status: "not_evaluated",
        mappedAction: toolName === "run_command" ? "command" : "write_file",
        decision: "not_evaluated",
        counts: { deny: 0, ask: 0, allow: 0 },
        matchedRules: [],
        applicableRulesCount: 0,
        invalidRuleCount: 0,
        note: "未評価（オプトインで ~/.gemini/antigravity-cli/settings.json の permissions を読取可能）",
      }
    : targetArg.includes("rm -rf")
      ? {
          evaluated: true,
          sourcePath: "~/.gemini/antigravity-cli/settings.json",
          status: "loaded",
          mappedAction: "command",
          decision: "deny",
          counts: { deny: 2, ask: 1, allow: 3 },
          matchedRules: [
            {
              list: "deny",
              raw: "command(rm -rf *)",
              action: "command",
              target: "rm -rf *",
              mode: "glob",
              matched: true,
            },
            {
              list: "ask",
              raw: "command(*)",
              action: "command",
              target: "*",
              mode: "wildcard",
              matched: true,
            },
          ],
          applicableRulesCount: 4,
          invalidRuleCount: 0,
          note: "Demo: Deny > Ask > Allow 優先順位で静的判定: DENY",
        }
      : {
          evaluated: true,
          sourcePath: "~/.gemini/antigravity-cli/settings.json",
          status: "loaded",
          mappedAction: toolName === "run_command" ? "command" : null,
          decision: toolName === "run_command" ? "ask" : "unmatched",
          counts: { deny: 2, ask: 1, allow: 3 },
          matchedRules:
            toolName === "run_command"
              ? (
                  [
                    {
                      list: "ask",
                      raw: "command(*)",
                      action: "command",
                      target: "*",
                      mode: "wildcard",
                      matched: true,
                    },
                    {
                      list: "allow",
                      raw: "command(git)",
                      action: "command",
                      target: "git",
                      mode: "prefix",
                      matched: targetArg.startsWith("git"),
                    },
                  ] as CliPermissionsEvaluation["matchedRules"]
                ).filter((r) => r.matched)
              : [],
          applicableRulesCount: toolName === "run_command" ? 4 : 0,
          invalidRuleCount: 0,
          note: "Demo: 実リポジトリでは npm run serve 経由で ~/.gemini/antigravity-cli/settings.json を読み取ります。",
        };

  return {
    snapshotId,
    event,
    toolName: event === "PreToolUse" || event === "PostToolUse" ? toolName : null,
    targetArg: targetArg || null,
    orderGuaranteed: false,
    matchedCount: matched.length,
    skippedCount: skipped.length,
    invalidCount: invalid.length,
    serialTimeoutSeconds,
    incompleteTimeout: invalid.length > 0,
    handlers,
    cliPermissions,
  };
}

export function buildDemoContractResult(
  event: AgyHookEvent,
  stdoutText: string,
): HookContractResponse {
  try {
    const parsed = JSON.parse(stdoutText) as Record<string, unknown>;
    const issues: HookContractResponse["issues"] = [];
    if ("additionalContext" in parsed) {
      issues.push({
        severity: "error",
        pointer: "$.additionalContext",
        code: "UNKNOWN_TOP_LEVEL_KEY",
        message: "未定義トップレベルキー（fail-open により出力全体が無視されるリスク）",
      });
    }
    if (typeof parsed.systemMessage === "string") {
      issues.push({
        severity: "error",
        pointer: "$.systemMessage",
        code: "UNKNOWN_TOP_LEVEL_KEY",
        message: "文字列不可（injectSteps[].systemMessage.systemMessage の入れ子が必要）",
      });
    }
    return {
      event,
      valid: issues.length === 0,
      runtimeEffect:
        issues.length === 0
          ? "Demo: 契約形式 OK（実検証は npm run serve 上で実行）"
          : "Demo: protojson 違反を検出（fail-open リスク）",
      issues,
      fixTemplate: DEMO_CONTRACT_VALID[event],
    };
  } catch {
    return {
      event,
      valid: false,
      runtimeEffect: "JSON 構文エラー",
      issues: [
        {
          severity: "error",
          pointer: "$",
          code: "INVALID_JSON",
          message: "有効な JSON オブジェクトとして解析できません。",
        },
      ],
      fixTemplate: DEMO_CONTRACT_VALID[event],
    };
  }
}

export function buildDemoMcpCost(
  snapshotId: string,
  serverItemId: string,
  toolsList: unknown,
  excludedToolNames: string[],
): McpSchemaCostResponse {
  const obj = toolsList as { tools?: Array<Record<string, unknown>>; nextCursor?: string };
  const rawTools = Array.isArray(obj.tools) ? obj.tools : [];
  const excluded = new Set(excludedToolNames);

  const tools = rawTools.map((t) => {
    const name = typeof t.name === "string" ? t.name : "unknown";
    const desc = typeof t.description === "string" ? t.description : "";
    const schema = (t.inputSchema ?? {}) as Record<string, unknown>;
    const props = (schema.properties ?? {}) as Record<string, unknown>;
    const descriptionTokens = demoRoughTokens(desc);
    const schemaTokens = demoRoughTokens(JSON.stringify(schema));
    const indexTokens = demoRoughTokens(JSON.stringify({ name, description: desc.slice(0, 80) }));
    const totalTokens = demoRoughTokens(
      JSON.stringify({ name, description: desc, inputSchema: schema }),
    );
    return {
      name,
      excluded: excluded.has(name),
      indexTokens,
      descriptionTokens,
      schemaTokens,
      totalTokens,
      paramCount: Object.keys(props).length,
    };
  });
  tools.sort((a, b) => b.totalTokens - a.totalTokens);
  const baselineIndexTokens = tools.reduce((s, t) => s + t.indexTokens, 0);
  const baselineSchemaTokens = tools.reduce((s, t) => s + t.totalTokens, 0);
  const included = tools.filter((t) => !t.excluded);
  const scenarioIndexTokens = included.reduce((s, t) => s + t.indexTokens, 0);
  const scenarioSchemaTokens = included.reduce((s, t) => s + t.totalTokens, 0);
  const deltaEagerTokens = Math.max(0, baselineSchemaTokens - scenarioSchemaTokens);
  const hasNextCursor = typeof obj.nextCursor === "string" && obj.nextCursor.length > 0;

  return {
    snapshotId,
    serverItemId,
    tokenizer: "demo-approx (実サーバーで BPE o200k_base)",
    serializationVersion: "json-compact-v1",
    coverage: hasNextCursor ? "partial" : "complete",
    hasNextCursor,
    totalTools: tools.length,
    excludedCount: tools.filter((t) => t.excluded).length,
    baselineIndexTokens,
    baselineSchemaTokens,
    scenarioIndexTokens,
    scenarioSchemaTokens,
    deltaEagerTokens,
    deltaPercent:
      baselineSchemaTokens > 0 ? Math.round((deltaEagerTokens / baselineSchemaTokens) * 100) : 0,
    tools,
    warnings: hasNextCursor
      ? ["nextCursor が含まれているため、全ツールの取得が完了していません（部分）。"]
      : [],
  };
}
