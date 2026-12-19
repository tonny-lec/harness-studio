export type Precision = "verified" | "estimated";

export type CoverageStatus = "complete" | "partial";

export type ScopeLayer =
  | "workspace"
  | "declared_workspace"
  | "global"
  | "builtin"
  | "declared_global"
  | "coexisting";

export type PrecedenceSlot = "workspace" | "declared_workspace" | "global" | "builtin";

export type ItemCategory = "rule" | "skill" | "plugin" | "hook" | "mcp" | "coexisting";

export type ItemStatus =
  | "loaded"
  | "shadowed"
  | "disabled"
  | "blocked"
  | "pointer_demoted"
  | "coexisting"
  | "error";

export type DisclosureMode =
  | "always_on"
  | "model_decision"
  | "metadata_only"
  | "lifecycle"
  | "transport"
  | "reference_only";

export type DiagnosticSeverity = "critical" | "warning" | "trim";

export type BudgetDisposition = "inline" | "pointer_demoted" | "exempt" | "not_applicable";

export type IncludeSegmentStatus = "included" | "missing" | "blocked" | "cycle";

export interface IncludeSegment {
  label: string;
  rawPath: string;
  displayPath: string;
  bytes: number;
  status: IncludeSegmentStatus;
  depth: number;
}

export interface PrecedenceStep {
  layer: PrecedenceSlot;
  state: "active" | "shadowed" | "absent" | "blocked" | "disabled";
  note?: string;
}

export interface McpMetadata {
  transport: "stdio" | "streamable_http" | "legacy_sse" | "invalid";
  envKeys: string[];
  endpointHost?: string;
}

export interface HookMetadata {
  events: string[];
  enabled: boolean;
  handlerCount: number;
}

export interface HarnessItem {
  id: string;
  category: ItemCategory;
  name: string;
  shortPath: string;
  displayPath: string;
  scope: ScopeLayer;
  status: ItemStatus;
  disclosure: DisclosureMode;
  bytes: number | null;
  expandedBytes: number | null;
  capBytes: number | null;
  truncated: boolean;
  truncatedBytes: number;
  estimatedTokens: number | null;
  budgetDisposition: BudgetDisposition;
  precedenceLane: PrecedenceStep[];
  resolutionReason: string;
  includeSegments: IncludeSegment[];
  mcpMeta?: McpMetadata;
  hookMeta?: HookMetadata;
  hasRawContent: boolean;
  diagnosticIds: string[];
}

export interface DiagnosticFinding {
  id: string;
  severity: DiagnosticSeverity;
  precision: Precision;
  code: string;
  title: string;
  summary: string;
  targetPath: string;
  itemId: string | null;
  metricLabel?: string;
  fixGuide: string;
}

export interface BudgetSegment {
  itemId: string;
  label: string;
  scope: ScopeLayer;
  estimatedTokens: number;
  disposition: "inline" | "pointer_demoted";
}

export interface BudgetSummary {
  capTokens: number;
  estimatedUsedTokens: number;
  utilizationPercent: number;
  precision: "estimated";
  estimator: string;
  segments: BudgetSegment[];
}

export interface CoverageSummary {
  status: CoverageStatus;
  blockedCount: number;
  notes: string[];
}

export interface HarnessSnapshot {
  schemaVersion: 1;
  snapshotId: string;
  adapterId: string;
  generatedAt: string;
  repoName: string;
  targetCwd: string;
  availableCwds: string[];
  includeGlobal: boolean;
  globalAvailable: boolean;
  coverage: CoverageSummary;
  budget: BudgetSummary;
  items: HarnessItem[];
  diagnostics: DiagnosticFinding[];
}

export interface ItemContentResponse {
  id: string;
  displayPath: string;
  content: string;
}

export type AgyHookEvent =
  | "SessionStart"
  | "PreToolUse"
  | "PostToolUse"
  | "PreInvocation"
  | "PostInvocation"
  | "Stop";

export type HookMatchState =
  | "matched"
  | "skipped"
  | "disabled"
  | "invalid_regex"
  | "unsupported_regex"
  | "misplaced"
  | "malformed";

export interface HookHandlerDryRun {
  id: string;
  sourceItemId: string;
  sourcePath: string;
  sourceLabel: string;
  scope: ScopeLayer;
  hookName: string;
  event: AgyHookEvent | "unknown";
  groupIndex: number;
  handlerIndex: number;
  enabled: boolean;
  matcher: string | null;
  matchState: HookMatchState;
  matchSpan?: { start: number; end: number };
  ambiguousPartialMatch?: boolean;
  reasonCode: string;
  reasonText: string;
  timeoutSeconds: number | null;
  isDefaultTimeout: boolean;
  failPolicy: "fail_open";
}

export type CliPermissionList = "deny" | "ask" | "allow";

export type CliPermissionDecision =
  | "deny"
  | "ask"
  | "allow"
  | "unmatched"
  | "not_evaluated"
  | "not_found"
  | "error";

export interface CliPermissionRuleMatch {
  list: CliPermissionList;
  raw: string;
  action: string;
  target: string;
  mode: "wildcard" | "regex" | "glob" | "prefix" | "invalid";
  matched: boolean;
  error?: string;
}

export interface CliPermissionsEvaluation {
  evaluated: boolean;
  sourcePath: string;
  status: "loaded" | "not_evaluated" | "not_found" | "blocked" | "invalid_json" | "empty";
  mappedAction: string | null;
  decision: CliPermissionDecision;
  counts: { deny: number; ask: number; allow: number };
  matchedRules: CliPermissionRuleMatch[];
  applicableRulesCount: number;
  invalidRuleCount: number;
  note: string;
}

export interface HookDryRunRequest {
  snapshotId: string;
  event: AgyHookEvent;
  toolName?: string;
  includeCliPermissions?: boolean;
  targetArg?: string;
}

export interface HookDryRunResponse {
  snapshotId: string;
  event: AgyHookEvent;
  toolName: string | null;
  targetArg: string | null;
  orderGuaranteed: false;
  matchedCount: number;
  skippedCount: number;
  invalidCount: number;
  serialTimeoutSeconds: number;
  incompleteTimeout: boolean;
  handlers: HookHandlerDryRun[];
  cliPermissions: CliPermissionsEvaluation;
}

export interface HookContractIssue {
  severity: "error" | "warning";
  pointer: string;
  code: string;
  message: string;
}

export interface HookContractRequest {
  event: AgyHookEvent;
  stdoutText: string;
}

export interface HookContractResponse {
  event: AgyHookEvent;
  valid: boolean;
  runtimeEffect: string;
  issues: HookContractIssue[];
  fixTemplate: string;
}

export interface McpToolCostItem {
  name: string;
  excluded: boolean;
  indexTokens: number;
  descriptionTokens: number;
  schemaTokens: number;
  totalTokens: number;
  paramCount: number;
}

export interface McpSchemaCostRequest {
  snapshotId: string;
  serverItemId: string;
  toolsList: unknown;
  excludedToolNames?: string[];
}

export interface McpSchemaCostResponse {
  snapshotId: string;
  serverItemId: string;
  tokenizer: string;
  serializationVersion: "json-compact-v1";
  coverage: CoverageStatus;
  hasNextCursor: boolean;
  totalTools: number;
  excludedCount: number;
  baselineIndexTokens: number;
  baselineSchemaTokens: number;
  scenarioIndexTokens: number;
  scenarioSchemaTokens: number;
  deltaEagerTokens: number;
  deltaPercent: number;
  tools: McpToolCostItem[];
  warnings: string[];
}
