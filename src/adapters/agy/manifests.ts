import path from "node:path";
import type { BoundedReader } from "../../core/boundedReader.js";
import { AGY_MAX_MANIFEST_DEPTH } from "./constants.js";

export interface ManifestEntry {
  rawPath: string;
  resolvedDir: string;
  includeOnly?: string[];
  exclude?: string[];
  declaredIn: string;
}

export interface BlockedManifestRef {
  rawPath: string;
  declaredIn: string;
  reason: "blocked_outside_root" | "symlink_escape" | "not_found" | "cycle" | "invalid_json";
  detail: string;
}

export interface ResolvedManifest {
  entries: ManifestEntry[];
  blocked: BlockedManifestRef[];
}

function isStringArray(val: unknown): val is string[] {
  return Array.isArray(val) && val.every((v) => typeof v === "string");
}

function isRecord(val: unknown): val is Record<string, unknown> {
  return val !== null && typeof val === "object" && !Array.isArray(val);
}

/**
 * Matches Antigravity's documented exclude/include_only literal rules:
 * - Without `/`, matches exact directory/item name.
 * - With `/`, performs raw suffix match against the path.
 */
export function matchesManifestFilter(
  itemName: string,
  fullPath: string,
  pattern: string,
): boolean {
  const normFull = fullPath.split(path.sep).join("/");
  if (!pattern.includes("/")) {
    return itemName === pattern;
  }
  return normFull.endsWith(pattern);
}

export function shouldIncludeDirectoryEntry(params: {
  itemName: string;
  itemFullPath: string;
  relativeSubpath: string;
  includeOnly?: string[];
  exclude?: string[];
}): boolean {
  const { itemName, itemFullPath, relativeSubpath, includeOnly, exclude } = params;
  if (exclude && exclude.some((pat) => matchesManifestFilter(itemName, itemFullPath, pat))) {
    return false;
  }
  if (!includeOnly || includeOnly.length === 0) {
    return true;
  }
  const normRel = relativeSubpath.split(path.sep).join("/");
  return includeOnly.some((pat) => {
    if (pat.startsWith("/") || pat.includes("..")) return false;
    return pat === itemName || pat === normRel;
  });
}

export async function resolveJsonManifest(params: {
  manifestPath: string;
  dotDir: string;
  repoRoot: string;
  allowedRoots: readonly string[];
  reader: BoundedReader;
}): Promise<ResolvedManifest> {
  const { manifestPath, dotDir, repoRoot, allowedRoots, reader } = params;
  const entries: ManifestEntry[] = [];
  const blocked: BlockedManifestRef[] = [];
  const visited = new Set<string>();

  async function load(filePath: string, baseDir: string, depth: number): Promise<void> {
    if (depth > AGY_MAX_MANIFEST_DEPTH) return;
    const read = await reader.readFileConfined(filePath, baseDir, allowedRoots);
    if (!read.ok) {
      if (read.reason === "not_found" && depth === 0) {
        return;
      }
      blocked.push({
        rawPath: filePath,
        declaredIn: reader.toDisplayPath(baseDir, repoRoot),
        reason:
          read.reason === "blocked_outside_root" || read.reason === "symlink_escape"
            ? read.reason
            : "not_found",
        detail: read.detail,
      });
      return;
    }

    if (visited.has(read.realPath)) {
      blocked.push({
        rawPath: filePath,
        declaredIn: reader.toDisplayPath(read.realPath, repoRoot),
        reason: "cycle",
        detail: "マニフェストの循環参照を検出しました。",
      });
      return;
    }
    visited.add(read.realPath);

    let parsed: unknown;
    try {
      parsed = JSON.parse(read.content);
    } catch {
      blocked.push({
        rawPath: filePath,
        declaredIn: reader.toDisplayPath(read.realPath, repoRoot),
        reason: "invalid_json",
        detail: "JSON の構文エラーのため解析できません。",
      });
      return;
    }

    if (!isRecord(parsed)) {
      blocked.push({
        rawPath: filePath,
        declaredIn: reader.toDisplayPath(read.realPath, repoRoot),
        reason: "invalid_json",
        detail: "マニフェストは JSON オブジェクトである必要があります。",
      });
      return;
    }

    const declaredIn = reader.toDisplayPath(read.realPath, repoRoot);
    const localDotDir = path.dirname(read.realPath);

    if (Array.isArray(parsed.inherits)) {
      for (const inh of parsed.inherits) {
        if (!isRecord(inh) || typeof inh.path !== "string") continue;
        await load(inh.path, localDotDir, depth + 1);
      }
    }

    if (Array.isArray(parsed.entries)) {
      for (const ent of parsed.entries) {
        if (!isRecord(ent) || typeof ent.path !== "string") continue;
        const primaryResolve = await reader.resolveConfined(ent.path, localDotDir, allowedRoots);
        let resolved = primaryResolve;
        if (
          !resolved.ok &&
          resolved.reason === "not_found" &&
          !path.isAbsolute(ent.path) &&
          !ent.path.startsWith("~")
        ) {
          resolved = await reader.resolveConfined(ent.path, repoRoot, allowedRoots);
        }
        if (!resolved.ok) {
          blocked.push({
            rawPath: ent.path,
            declaredIn,
            reason:
              resolved.reason === "blocked_outside_root" || resolved.reason === "symlink_escape"
                ? resolved.reason
                : "not_found",
            detail: resolved.detail,
          });
          continue;
        }
        entries.push({
          rawPath: ent.path,
          resolvedDir: resolved.realPath,
          includeOnly: isStringArray(ent.include_only) ? ent.include_only : undefined,
          exclude: isStringArray(ent.exclude) ? ent.exclude : undefined,
          declaredIn,
        });
      }
    }
  }

  await load(manifestPath, dotDir, 0);
  return { entries, blocked };
}
