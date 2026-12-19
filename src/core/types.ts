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
