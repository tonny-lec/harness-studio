import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";

export type ReadFailureReason =
  | "not_found"
  | "blocked_outside_root"
  | "symlink_escape"
  | "too_large"
  | "not_regular_file"
  | "limit_exceeded"
  | "read_error";

export type ReadResult =
  | { ok: true; realPath: string; content: string; bytes: number }
  | { ok: false; reason: ReadFailureReason; detail: string };

export type ResolveResult =
  | { ok: true; realPath: string; matchedRoot: string }
  | {
      ok: false;
      reason: "not_found" | "blocked_outside_root" | "symlink_escape" | "read_error";
      detail: string;
    };

export interface BoundedReaderLimits {
  maxFileBytes: number;
  maxTotalFiles: number;
  maxTotalBytes: number;
  maxDirDepth: number;
}

const DEFAULT_LIMITS: BoundedReaderLimits = {
  maxFileBytes: 1_048_576,
  maxTotalFiles: 500,
  maxTotalBytes: 10_485_760,
  maxDirDepth: 8,
};

const SKIPPED_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "dist-server",
  ".next",
  "build",
  "coverage",
  ".turbo",
  ".cache",
]);

function isInsideRoot(candidate: string, root: string): boolean {
  const rel = path.relative(root, candidate);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

export class BoundedReader {
  private readonly limits: BoundedReaderLimits;
  private readonly realRootCache = new Map<string, string>();
  private filesRead = 0;
  private bytesRead = 0;
  public readonly homeDir: string;

  constructor(options?: { limits?: Partial<BoundedReaderLimits>; homeDir?: string }) {
    this.limits = { ...DEFAULT_LIMITS, ...options?.limits };
    this.homeDir = options?.homeDir ?? os.homedir();
  }

  public async canonicalizeRoot(rootPath: string): Promise<string | null> {
    const cached = this.realRootCache.get(rootPath);
    if (cached) return cached;
    try {
      const real = await fs.realpath(rootPath);
      const stat = await fs.stat(real);
      if (!stat.isDirectory()) return null;
      this.realRootCache.set(rootPath, real);
      return real;
    } catch {
      return null;
    }
  }

  public expandPath(rawPath: string, baseDir: string, repoRoot: string): string {
    if (rawPath === "~") return this.homeDir;
    if (rawPath.startsWith("~/")) {
      return path.join(this.homeDir, rawPath.slice(2));
    }
    if (path.isAbsolute(rawPath)) {
      return path.normalize(rawPath);
    }
    // Prefer baseDir; caller can fall back to repoRoot separately if desired.
    return path.resolve(baseDir, rawPath);
  }

  public async resolveConfined(
    rawPath: string,
    baseDir: string,
    allowedRoots: readonly string[],
  ): Promise<ResolveResult> {
    if (allowedRoots.length === 0) {
      return {
        ok: false,
        reason: "blocked_outside_root",
        detail: "許可されたルートがありません。",
      };
    }

    const rootPairs: Array<{ lexical: string; canonical: string }> = [];
    for (const root of allowedRoots) {
      const real = await this.canonicalizeRoot(root);
      if (real) {
        rootPairs.push({ lexical: path.resolve(root), canonical: real });
      }
    }
    if (rootPairs.length === 0) {
      return { ok: false, reason: "not_found", detail: "ルートディレクトリが存在しません。" };
    }

    const candidate =
      rawPath === "~"
        ? this.homeDir
        : rawPath.startsWith("~/")
          ? path.join(this.homeDir, rawPath.slice(2))
          : path.isAbsolute(rawPath)
            ? path.normalize(rawPath)
            : path.resolve(baseDir, rawPath);

    const lexicalAllowed = rootPairs.some(
      (pair) => isInsideRoot(candidate, pair.canonical) || isInsideRoot(candidate, pair.lexical),
    );
    if (!lexicalAllowed) {
      return {
        ok: false,
        reason: "blocked_outside_root",
        detail: `許可ルート外への参照のためブロックしました: ${rawPath}`,
      };
    }

    let realPath: string;
    try {
      realPath = await fs.realpath(candidate);
    } catch (error) {
      const code = error && typeof error === "object" && "code" in error ? String(error.code) : "";
      if (code === "ENOENT" || code === "ENOTDIR") {
        return { ok: false, reason: "not_found", detail: `対象が見つかりません: ${rawPath}` };
      }
      return { ok: false, reason: "read_error", detail: `パス解決に失敗しました: ${rawPath}` };
    }

    const matchedPair = rootPairs.find((pair) => isInsideRoot(realPath, pair.canonical));
    if (!matchedPair) {
      return {
        ok: false,
        reason: "symlink_escape",
        detail: `シンボリックリンク先が許可ルート外のためブロックしました: ${rawPath}`,
      };
    }

    return { ok: true, realPath, matchedRoot: matchedPair.canonical };
  }

  public async readFileConfined(
    rawPath: string,
    baseDir: string,
    allowedRoots: readonly string[],
  ): Promise<ReadResult> {
    if (this.filesRead >= this.limits.maxTotalFiles) {
      return {
        ok: false,
        reason: "limit_exceeded",
        detail: `スキャン上限ファイル数 (${this.limits.maxTotalFiles}) に到達しました。`,
      };
    }

    const resolved = await this.resolveConfined(rawPath, baseDir, allowedRoots);
    if (!resolved.ok) return resolved;

    try {
      const stat = await fs.stat(resolved.realPath);
      if (!stat.isFile()) {
        return {
          ok: false,
          reason: "not_regular_file",
          detail: `通常ファイルではありません: ${rawPath}`,
        };
      }
      if (stat.size > this.limits.maxFileBytes) {
        return {
          ok: false,
          reason: "too_large",
          detail: `単体ファイル読取上限 (${this.limits.maxFileBytes} B) を超過しています。`,
        };
      }
      if (this.bytesRead + stat.size > this.limits.maxTotalBytes) {
        return {
          ok: false,
          reason: "limit_exceeded",
          detail: `合計読取上限 (${this.limits.maxTotalBytes} B) に到達しました。`,
        };
      }

      const buf = await fs.readFile(resolved.realPath);
      this.filesRead += 1;
      this.bytesRead += buf.byteLength;
      return {
        ok: true,
        realPath: resolved.realPath,
        content: buf.toString("utf8"),
        bytes: buf.byteLength,
      };
    } catch {
      return { ok: false, reason: "read_error", detail: `ファイル読取に失敗しました: ${rawPath}` };
    }
  }

  public async listDirEntries(
    dirPath: string,
    allowedRoots: readonly string[],
  ): Promise<
    | {
        ok: true;
        realDir: string;
        entries: Array<{ name: string; isDir: boolean; isFile: boolean }>;
      }
    | { ok: false; reason: ReadFailureReason }
  > {
    const resolved = await this.resolveConfined(dirPath, dirPath, allowedRoots);
    if (!resolved.ok) return resolved;
    try {
      const stat = await fs.stat(resolved.realPath);
      if (!stat.isDirectory()) {
        return { ok: false, reason: "not_regular_file" };
      }
      const dirents = await fs.readdir(resolved.realPath, { withFileTypes: true });
      const entries: Array<{ name: string; isDir: boolean; isFile: boolean }> = [];
      for (const d of dirents) {
        if (d.isSymbolicLink()) {
          // Verify symlink target stays inside allowed roots before surfacing.
          const child = await this.resolveConfined(
            path.join(resolved.realPath, d.name),
            resolved.realPath,
            allowedRoots,
          );
          if (!child.ok) continue;
          try {
            const st = await fs.stat(child.realPath);
            entries.push({ name: d.name, isDir: st.isDirectory(), isFile: st.isFile() });
          } catch {
            continue;
          }
        } else {
          entries.push({ name: d.name, isDir: d.isDirectory(), isFile: d.isFile() });
        }
      }
      entries.sort((a, b) => a.name.localeCompare(b.name));
      return { ok: true, realDir: resolved.realPath, entries };
    } catch {
      return { ok: false, reason: "read_error" };
    }
  }

  public async listRepoDirectories(
    repoRoot: string,
    maxDepth = 3,
    maxDirs = 60,
  ): Promise<string[]> {
    const realRoot = await this.canonicalizeRoot(repoRoot);
    if (!realRoot) return ["."];

    const result: string[] = ["."];
    const queue: Array<{ abs: string; rel: string; depth: number }> = [
      { abs: realRoot, rel: ".", depth: 0 },
    ];

    while (queue.length > 0 && result.length < maxDirs) {
      const current = queue.shift()!;
      if (current.depth >= maxDepth) continue;
      let dirents;
      try {
        dirents = await fs.readdir(current.abs, { withFileTypes: true });
      } catch {
        continue;
      }
      dirents.sort((a, b) => a.name.localeCompare(b.name));
      for (const d of dirents) {
        if (!d.isDirectory() || d.isSymbolicLink()) continue;
        if (SKIPPED_DIRS.has(d.name) || d.name.startsWith(".")) continue;
        const nextRel = current.rel === "." ? d.name : `${current.rel}/${d.name}`;
        result.push(nextRel);
        if (result.length >= maxDirs) break;
        queue.push({ abs: path.join(current.abs, d.name), rel: nextRel, depth: current.depth + 1 });
      }
    }

    return result;
  }

  public toDisplayPath(absPath: string, repoRoot: string): string {
    const normAbs = path.normalize(absPath);
    const normRepo = path.normalize(repoRoot);
    if (isInsideRoot(normAbs, normRepo)) {
      const rel = path.relative(normRepo, normAbs);
      return rel === "" ? "." : rel.split(path.sep).join("/");
    }
    if (isInsideRoot(normAbs, this.homeDir)) {
      const rel = path.relative(this.homeDir, normAbs);
      return `~/${rel.split(path.sep).join("/")}`;
    }
    return path.basename(normAbs);
  }
}
