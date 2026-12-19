import crypto from "node:crypto";
import type { AgyHookEvent, HarnessSnapshot, ScopeLayer } from "./types.js";
import type { BoundedReader } from "./boundedReader.js";

export function stableId(prefix: string, seed: string): string {
  const hash = crypto.createHash("sha256").update(`${prefix}:${seed}`).digest("hex").slice(0, 12);
  return `${prefix}_${hash}`;
}

export interface ParsedHookHandlerRecord {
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
  timeoutSeconds: number | null;
  isDefaultTimeout: boolean;
  invalidReason?: { code: string; message: string };
  isMisplaced?: boolean;
}

export interface InspectInput {
  repoRoot: string;
  targetCwd: string;
  globalRoot: string | null;
  includeGlobal: boolean;
}

export interface InspectResult {
  snapshot: HarnessSnapshot;
  contentById: ReadonlyMap<string, string>;
  hookHandlers: readonly ParsedHookHandlerRecord[];
}

export interface HarnessAdapter {
  readonly id: string;
  inspect(input: InspectInput, reader: BoundedReader): Promise<InspectResult>;
}
