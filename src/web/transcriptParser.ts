import { StreamingSha256 } from "../core/streamingSha256.js";
import type { TranscriptRunTelemetry, TranscriptStepSummary } from "../core/types.js";

export const MAX_TRANSCRIPT_FILE_BYTES = 100 * 1024 * 1024;
export const MAX_LINE_BYTES = 2 * 1024 * 1024;
export const MAX_STEPS = 100_000;
export const MAX_PERSISTED_STEPS = 400;
export const MAX_EXCERPT_CHARS = 320;

export interface EphemeralStepEvidence {
  lineNumber: number;
  stepIndex: number | null;
  source: string;
  type: string;
  toolNames: string[];
  exitCode: number | null;
  excerpt: string;
  truncated: boolean;
}

export interface ParsedTranscriptImport {
  telemetry: TranscriptRunTelemetry;
  ephemeralSteps: EphemeralStepEvidence[];
}

function isRecord(val: unknown): val is Record<string, unknown> {
  return val !== null && typeof val === "object" && !Array.isArray(val);
}

function toNumOrNull(val: unknown): number | null {
  if (typeof val === "number" && Number.isFinite(val) && val >= 0) return Math.floor(val);
  return null;
}

function buildExcerpt(rec: Record<string, unknown>): string {
  const candidates: string[] = [];
  if (typeof rec.content === "string" && rec.content.trim().length > 0) {
    candidates.push(rec.content.trim());
  }
  if (Array.isArray(rec.tool_calls) && rec.tool_calls.length > 0) {
    const names = rec.tool_calls
      .map((tc) => (isRecord(tc) && typeof tc.name === "string" ? tc.name : ""))
      .filter(Boolean);
    if (names.length > 0 && candidates.length === 0) {
      candidates.push(`tool_calls: ${names.join(", ")}`);
    }
  }
  const combined = candidates.join(" ").replace(/\s+/g, " ").trim();
  if (combined.length <= MAX_EXCERPT_CHARS) return combined;
  return `${combined.slice(0, MAX_EXCERPT_CHARS)}…`;
}

function prioritizePersistedSteps(steps: TranscriptStepSummary[]): TranscriptStepSummary[] {
  if (steps.length <= MAX_PERSISTED_STEPS) return steps;
  const highPriority = steps.filter(
    (s) =>
      s.type === "USER_INPUT" ||
      (s.exitCode !== null && s.exitCode !== 0) ||
      s.type === "PLANNER_RESPONSE",
  );
  if (highPriority.length >= MAX_PERSISTED_STEPS) {
    const tail = highPriority.slice(-(MAX_PERSISTED_STEPS - 20));
    const head = highPriority.slice(0, 20);
    return [...head, ...tail];
  }
  const chosen = new Set(highPriority.map((s) => s.lineNumber));
  const out = [...highPriority];
  for (let i = steps.length - 1; i >= 0 && out.length < MAX_PERSISTED_STEPS; i -= 1) {
    if (!chosen.has(steps[i].lineNumber)) {
      chosen.add(steps[i].lineNumber);
      out.push(steps[i]);
    }
  }
  return out.sort((a, b) => a.lineNumber - b.lineNumber);
}

export async function parseTranscriptStream(params: {
  stream: ReadableStream<Uint8Array>;
  fileName: string;
  byteSize: number;
  onProgress?: (bytesRead: number, totalBytes: number) => void;
  signal?: AbortSignal;
}): Promise<ParsedTranscriptImport> {
  const { stream, fileName, byteSize, onProgress, signal } = params;
  if (byteSize > MAX_TRANSCRIPT_FILE_BYTES) {
    throw new Error(
      `ファイルサイズが上限 (${Math.round(MAX_TRANSCRIPT_FILE_BYTES / (1024 * 1024))} MiB) を超過しています。`,
    );
  }

  const reader = stream.getReader();
  const hasher = new StreamingSha256();
  const decoder = new TextDecoder("utf-8", { fatal: false });

  let bytesRead = 0;
  let lineNumber = 0;
  let malformedLines = 0;
  let skippedOversizedLines = 0;
  let truncatedStepCount = 0;
  let toolCallCount = 0;
  let nonZeroExitCount = 0;
  let inputTokensSum = 0;
  let sawInputTokens = false;
  let cacheReadTokensSum = 0;
  let sawCacheReadTokens = false;
  let outputTokensSum = 0;
  let sawOutputTokens = false;
  let minTs = Number.POSITIVE_INFINITY;
  let maxTs = Number.NEGATIVE_INFINITY;
  const modelsSet = new Set<string>();
  const allSteps: TranscriptStepSummary[] = [];
  const ephemeralSteps: EphemeralStepEvidence[] = [];

  let lineChunks: Uint8Array[] = [];
  let lineByteLen = 0;
  let skippingOversized = false;

  const processCompletedLine = () => {
    lineNumber += 1;
    if (skippingOversized) {
      skippedOversizedLines += 1;
      skippingOversized = false;
      lineChunks = [];
      lineByteLen = 0;
      return;
    }

    if (lineByteLen === 0) {
      lineChunks = [];
      return;
    }

    const joined = new Uint8Array(lineByteLen);
    let pos = 0;
    for (const c of lineChunks) {
      joined.set(c, pos);
      pos += c.byteLength;
    }
    lineChunks = [];
    lineByteLen = 0;

    let trimLen = joined.byteLength;
    if (trimLen > 0 && joined[trimLen - 1] === 0x0d) {
      trimLen -= 1;
    }
    if (trimLen === 0) return;

    const lineText = decoder.decode(joined.subarray(0, trimLen));
    let parsed: unknown;
    try {
      parsed = JSON.parse(lineText);
    } catch {
      malformedLines += 1;
      return;
    }
    if (!isRecord(parsed)) {
      malformedLines += 1;
      return;
    }
    if (allSteps.length >= MAX_STEPS) {
      return;
    }

    const stepIndex = toNumOrNull(parsed.step_index);
    const source = typeof parsed.source === "string" ? parsed.source.slice(0, 40) : "UNKNOWN";
    const type = typeof parsed.type === "string" ? parsed.type.slice(0, 64) : "UNKNOWN";
    const status = typeof parsed.status === "string" ? parsed.status.slice(0, 40) : null;
    const createdAt = typeof parsed.created_at === "string" ? parsed.created_at.slice(0, 40) : null;
    if (createdAt) {
      const ts = Date.parse(createdAt);
      if (Number.isFinite(ts)) {
        if (ts < minTs) minTs = ts;
        if (ts > maxTs) maxTs = ts;
      }
    }

    const model =
      typeof parsed.model === "string" && parsed.model.trim().length > 0
        ? parsed.model.trim().slice(0, 80)
        : null;
    if (model) modelsSet.add(model);

    const inputTokens = toNumOrNull(parsed.input_tokens);
    if (inputTokens !== null) {
      sawInputTokens = true;
      inputTokensSum += inputTokens;
    }
    const cacheReadTokens = toNumOrNull(parsed.cache_read_tokens);
    if (cacheReadTokens !== null) {
      sawCacheReadTokens = true;
      cacheReadTokensSum += cacheReadTokens;
    }
    const outputTokens = toNumOrNull(parsed.output_tokens);
    if (outputTokens !== null) {
      sawOutputTokens = true;
      outputTokensSum += outputTokens;
    }

    const toolNames = Array.isArray(parsed.tool_calls)
      ? parsed.tool_calls
          .map((tc) => (isRecord(tc) && typeof tc.name === "string" ? tc.name.slice(0, 80) : ""))
          .filter(Boolean)
      : [];
    toolCallCount += toolNames.length;

    const exitCode =
      typeof parsed.exit_code === "number" && Number.isFinite(parsed.exit_code)
        ? Math.trunc(parsed.exit_code)
        : null;
    if (exitCode !== null && exitCode !== 0) {
      nonZeroExitCount += 1;
    }

    const truncatedFields = Array.isArray(parsed.truncated_fields)
      ? parsed.truncated_fields
          .filter((f): f is string => typeof f === "string" && f.length > 0)
          .slice(0, 12)
          .map((f) => f.slice(0, 64))
      : [];
    if (truncatedFields.length > 0) {
      truncatedStepCount += 1;
    }

    allSteps.push({
      lineNumber,
      stepIndex,
      source,
      type,
      status,
      createdAt,
      model,
      inputTokens,
      cacheReadTokens,
      outputTokens,
      toolNames: toolNames.slice(0, 20),
      exitCode,
      truncatedFields,
    });

    if (ephemeralSteps.length < MAX_PERSISTED_STEPS * 2) {
      ephemeralSteps.push({
        lineNumber,
        stepIndex,
        source,
        type,
        toolNames: toolNames.slice(0, 20),
        exitCode,
        excerpt: buildExcerpt(parsed),
        truncated: truncatedFields.length > 0,
      });
    }
  };

  try {
    while (true) {
      if (signal?.aborted) {
        throw new Error("インポートがキャンセルされました。");
      }
      const { value, done } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;

      bytesRead += value.byteLength;
      if (bytesRead > MAX_TRANSCRIPT_FILE_BYTES) {
        throw new Error("読取中にファイルサイズ上限 (100 MiB) を超過しました。");
      }
      hasher.update(value);

      let start = 0;
      for (let i = 0; i < value.byteLength; i += 1) {
        if (value[i] === 0x0a) {
          if (!skippingOversized && i > start) {
            const slice = value.subarray(start, i);
            if (lineByteLen + slice.byteLength > MAX_LINE_BYTES) {
              skippingOversized = true;
              lineChunks = [];
              lineByteLen = 0;
            } else {
              lineChunks.push(slice.slice());
              lineByteLen += slice.byteLength;
            }
          }
          processCompletedLine();
          start = i + 1;
        }
      }

      if (!skippingOversized && start < value.byteLength) {
        const tail = value.subarray(start);
        if (lineByteLen + tail.byteLength > MAX_LINE_BYTES) {
          skippingOversized = true;
          lineChunks = [];
          lineByteLen = 0;
        } else {
          lineChunks.push(tail.slice());
          lineByteLen += tail.byteLength;
        }
      }

      onProgress?.(bytesRead, byteSize);
    }

    if (lineByteLen > 0 || skippingOversized) {
      processCompletedLine();
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }

  const transcriptSha256 = hasher.digestHex();
  const observedElapsedMs =
    Number.isFinite(minTs) && Number.isFinite(maxTs) && maxTs >= minTs ? maxTs - minTs : null;

  return {
    telemetry: {
      transcriptSha256,
      fileName: fileName.slice(0, 160),
      byteSize: bytesRead,
      totalLines: lineNumber,
      malformedLines,
      skippedOversizedLines,
      truncatedStepCount,
      models: Array.from(modelsSet).sort().slice(0, 10),
      inputTokens: sawInputTokens ? inputTokensSum : null,
      cacheReadTokens: sawCacheReadTokens ? cacheReadTokensSum : null,
      outputTokens: sawOutputTokens ? outputTokensSum : null,
      toolCallCount,
      nonZeroExitCount,
      observedElapsedMs,
      steps: prioritizePersistedSteps(allSteps),
    },
    ephemeralSteps,
  };
}

export async function parseTranscriptText(
  text: string,
  fileName = "transcript.jsonl",
): Promise<ParsedTranscriptImport> {
  const bytes = new TextEncoder().encode(text);
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
  return parseTranscriptStream({
    stream,
    fileName,
    byteSize: bytes.byteLength,
  });
}
