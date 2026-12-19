import crypto from "node:crypto";
import type { HarnessSnapshot } from "./types.js";
import type { BoundedReader } from "./boundedReader.js";

export function stableId(prefix: string, seed: string): string {
  const hash = crypto.createHash("sha256").update(`${prefix}:${seed}`).digest("hex").slice(0, 12);
  return `${prefix}_${hash}`;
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
}

export interface HarnessAdapter {
  readonly id: string;
  inspect(input: InspectInput, reader: BoundedReader): Promise<InspectResult>;
}
