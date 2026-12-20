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
  manifest: HarnessManifest;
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

export interface HarnessManifestItem {
  id: string;
  category: ItemCategory;
  name: string;
  displayPath: string;
  scope: ScopeLayer;
  status: ItemStatus;
  disclosure: DisclosureMode;
  bytes: number | null;
  expandedBytes: number | null;
  truncated: boolean;
  estimatedTokens: number | null;
  budgetDisposition: BudgetDisposition;
  contentDigest: string | null;
}

export interface HarnessManifest {
  manifestVersion: 1;
  manifestHash: string;
  adapterId: string;
  repoName: string;
  targetCwd: string;
  includeGlobal: boolean;
  coverageStatus: CoverageStatus;
  budgetCapTokens: number;
  budgetUsedTokens: number;
  items: HarnessManifestItem[];
}

export type EvalOutcome = "unjudged" | "pass" | "fail" | "inconclusive";

export type EvalBindingState = "unbound" | "manually_attested" | "verified_at_capture";

export type EvalVariantSlot = "A" | "B";

export interface EvalEvidenceAnchor {
  transcriptSha256: string;
  lineNumber: number;
  stepIndex: number | null;
  summary: string;
}

export interface TranscriptStepSummary {
  lineNumber: number;
  stepIndex: number | null;
  source: string;
  type: string;
  status: string | null;
  createdAt: string | null;
  model: string | null;
  inputTokens: number | null;
  cacheReadTokens: number | null;
  outputTokens: number | null;
  toolNames: string[];
  exitCode: number | null;
  truncatedFields: string[];
  content?: never;
  thinking?: never;
  args?: never;
  output?: never;
}

export interface TranscriptRunTelemetry {
  transcriptSha256: string;
  fileName: string;
  byteSize: number;
  totalLines: number;
  malformedLines: number;
  skippedOversizedLines: number;
  truncatedStepCount: number;
  models: string[];
  inputTokens: number | null;
  cacheReadTokens: number | null;
  outputTokens: number | null;
  toolCallCount: number;
  nonZeroExitCount: number;
  observedElapsedMs: number | null;
  steps: TranscriptStepSummary[];
}

export interface RubricCriterion {
  id: string;
  title: string;
  promotedFromTag?: string;
  active: boolean;
}

export interface RubricVersion {
  version: number;
  createdAt: string;
  criteria: RubricCriterion[];
}

export interface EvalRunRecord {
  id: string;
  caseId: string;
  variant: EvalVariantSlot | null;
  bindingState: EvalBindingState;
  manifestHash: string | null;
  importedAt: string;
  telemetry: TranscriptRunTelemetry;
  outcome: EvalOutcome;
  evidenceAnchors: EvalEvidenceAnchor[];
  failureTags: string[];
  rootCauseNote: string;
  rubricVersion: number | null;
  rubricChecks: Record<string, boolean | null>;
  updatedAt: string;
}

export interface EvalSuiteState {
  schemaVersion: 1;
  repoHash: string;
  revision: number;
  updatedAt: string;
  pinnedVariants: {
    A: HarnessManifest | null;
    B: HarnessManifest | null;
  };
  rubricVersions: RubricVersion[];
  runs: EvalRunRecord[];
}

export interface EvalSuiteResponse {
  storagePathDisplay: string;
  suite: EvalSuiteState;
}

export interface EvalImportRunResponse extends EvalSuiteResponse {
  runId: string;
  deduplicated: boolean;
}

export interface ManifestDiffEntry {
  kind: "added" | "removed" | "modified" | "disposition_changed";
  displayPath: string;
  category: ItemCategory;
  before?: HarnessManifestItem;
  after?: HarnessManifestItem;
  detail: string;
}

export interface ManifestDiffSummary {
  fromHash: string;
  toHash: string;
  budgetDeltaTokens: number;
  scopeMismatch: boolean;
  entries: ManifestDiffEntry[];
}

export type PairedCaseCategory = "improved" | "regressed" | "both_pass" | "both_fail";

export interface PairedCaseComparison {
  caseId: string;
  runA: EvalRunRecord;
  runB: EvalRunRecord;
  category: PairedCaseCategory;
  confounders: string[];
  inputDelta: number | null;
  cacheReadDelta: number | null;
  outputDelta: number | null;
  toolCallDelta: number;
  nonZeroExitDelta: number;
  elapsedDeltaMs: number | null;
}

export interface MetricDeltaSummary {
  avgDelta: number | null;
  coverage: number;
}

export interface AbComparisonReport {
  smallSampleThreshold: number;
  isSmallSample: boolean;
  totalUniqueCases: number;
  pairedCount: number;
  staleManifestCount: number;
  oneSidedMissingCount: number;
  unjudgedOrInconclusiveCount: number;
  matrix: {
    improved: number;
    regressed: number;
    bothPass: number;
    bothFail: number;
  };
  metricDeltas: {
    inputTokens: MetricDeltaSummary;
    cacheReadTokens: MetricDeltaSummary;
    outputTokens: MetricDeltaSummary;
    toolCalls: MetricDeltaSummary;
    nonZeroExits: MetricDeltaSummary;
  };
  confounderCounts: {
    modelMismatch: number;
    truncatedLogs: number;
    rubricMismatch: number;
    scopeMismatch: boolean;
  };
  pairs: PairedCaseComparison[];
  manifestDiff: ManifestDiffSummary | null;
}
