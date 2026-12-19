import path from "node:path";
import type { BoundedReader } from "../../core/boundedReader.js";
import type { IncludeSegment } from "../../core/types.js";
import { utf8ByteLength } from "../../core/tokens.js";
import { AGY_MAX_INCLUDE_DEPTH } from "./constants.js";

const INCLUDE_PATTERN = /@\[([^\]\r\n]+)\]\(([^)\r\n]+)\)/g;

export interface IncludeExpansionResult {
  expandedText: string;
  expandedBytes: number;
  segments: IncludeSegment[];
  hasCycle: boolean;
  blockedCount: number;
  missingCount: number;
}

function maskFencedCodeBlocks(text: string): Array<{ text: string; isCode: boolean }> {
  const parts: Array<{ text: string; isCode: boolean }> = [];
  const lines = text.split("\n");
  let buffer: string[] = [];
  let inFence = false;
  let fenceMarker = "";

  for (let i = 0; i < lines.length; i += 1) {
    const line = i < lines.length - 1 ? `${lines[i]}\n` : lines[i];
    const trimmed = lines[i].trimStart();
    if (!inFence && (trimmed.startsWith("```") || trimmed.startsWith("~~~"))) {
      if (buffer.length > 0) {
        parts.push({ text: buffer.join(""), isCode: false });
        buffer = [];
      }
      inFence = true;
      fenceMarker = trimmed.slice(0, 3);
      buffer.push(line);
      continue;
    }
    if (inFence && trimmed.startsWith(fenceMarker)) {
      buffer.push(line);
      parts.push({ text: buffer.join(""), isCode: true });
      buffer = [];
      inFence = false;
      fenceMarker = "";
      continue;
    }
    buffer.push(line);
  }

  if (buffer.length > 0) {
    parts.push({ text: buffer.join(""), isCode: inFence });
  }
  return parts;
}

export async function expandRuleIncludes(params: {
  rootFileRealPath: string;
  rootContent: string;
  rootDisplayPath: string;
  allowedRoots: readonly string[];
  repoRoot: string;
  reader: BoundedReader;
}): Promise<IncludeExpansionResult> {
  const { rootFileRealPath, rootContent, rootDisplayPath, allowedRoots, repoRoot, reader } = params;
  const segments: IncludeSegment[] = [
    {
      label: "root",
      rawPath: rootDisplayPath,
      displayPath: rootDisplayPath,
      bytes: utf8ByteLength(rootContent),
      status: "included",
      depth: 0,
    },
  ];

  let hasCycle = false;
  let blockedCount = 0;
  let missingCount = 0;

  async function expandRecursive(
    content: string,
    currentRealPath: string,
    depth: number,
    stack: Set<string>,
  ): Promise<string> {
    if (depth >= AGY_MAX_INCLUDE_DEPTH) {
      return content;
    }

    const baseDir = path.dirname(currentRealPath);
    const chunks = maskFencedCodeBlocks(content);
    let output = "";

    for (const chunk of chunks) {
      if (chunk.isCode) {
        output += chunk.text;
        continue;
      }

      INCLUDE_PATTERN.lastIndex = 0;
      let cursor = 0;
      let match: RegExpExecArray | null;
      while ((match = INCLUDE_PATTERN.exec(chunk.text)) !== null) {
        output += chunk.text.slice(cursor, match.index);
        cursor = match.index + match[0].length;

        const label = match[1].trim();
        const rawTarget = match[2].trim();

        const resolved = await reader.resolveConfined(rawTarget, baseDir, allowedRoots);
        if (!resolved.ok) {
          if (resolved.reason === "blocked_outside_root" || resolved.reason === "symlink_escape") {
            blockedCount += 1;
            segments.push({
              label,
              rawPath: rawTarget,
              displayPath: rawTarget,
              bytes: 0,
              status: "blocked",
              depth: depth + 1,
            });
          } else {
            missingCount += 1;
            segments.push({
              label,
              rawPath: rawTarget,
              displayPath: rawTarget,
              bytes: 0,
              status: "missing",
              depth: depth + 1,
            });
          }
          output += match[0];
          continue;
        }

        if (stack.has(resolved.realPath)) {
          hasCycle = true;
          segments.push({
            label,
            rawPath: rawTarget,
            displayPath: reader.toDisplayPath(resolved.realPath, repoRoot),
            bytes: 0,
            status: "cycle",
            depth: depth + 1,
          });
          output += match[0];
          continue;
        }

        const childRead = await reader.readFileConfined(resolved.realPath, baseDir, allowedRoots);
        if (!childRead.ok) {
          if (
            childRead.reason === "blocked_outside_root" ||
            childRead.reason === "symlink_escape"
          ) {
            blockedCount += 1;
          } else {
            missingCount += 1;
          }
          segments.push({
            label,
            rawPath: rawTarget,
            displayPath: reader.toDisplayPath(resolved.realPath, repoRoot),
            bytes: 0,
            status:
              childRead.reason === "blocked_outside_root" || childRead.reason === "symlink_escape"
                ? "blocked"
                : "missing",
            depth: depth + 1,
          });
          output += match[0];
          continue;
        }

        const childDisplay = reader.toDisplayPath(childRead.realPath, repoRoot);
        segments.push({
          label,
          rawPath: rawTarget,
          displayPath: childDisplay,
          bytes: childRead.bytes,
          status: "included",
          depth: depth + 1,
        });

        const nextStack = new Set(stack);
        nextStack.add(childRead.realPath);
        const childExpanded = await expandRecursive(
          childRead.content,
          childRead.realPath,
          depth + 1,
          nextStack,
        );
        output += childExpanded;
      }

      output += chunk.text.slice(cursor);
    }

    return output;
  }

  const expandedText = await expandRecursive(
    rootContent,
    rootFileRealPath,
    0,
    new Set([rootFileRealPath]),
  );

  // Attribute root segment bytes strictly to the root file minus raw include directives,
  // while keeping segment totals clear for visual stacking.
  return {
    expandedText,
    expandedBytes: utf8ByteLength(expandedText),
    segments,
    hasCycle,
    blockedCount,
    missingCount,
  };
}
