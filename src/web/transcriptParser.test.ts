import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { MAX_LINE_BYTES, parseTranscriptStream, parseTranscriptText } from "./transcriptParser.js";

describe("parseTranscriptText", () => {
  it("parses real Antigravity JSONL shape without retaining raw prompt/thinking/output in telemetry", async () => {
    const lines = [
      JSON.stringify({
        step_index: 0,
        source: "USER_EXPLICIT",
        type: "USER_INPUT",
        status: "DONE",
        created_at: "2026-12-20T00:00:00Z",
        content: "TOP_SECRET_USER_PROMPT",
      }),
      JSON.stringify({
        step_index: 1,
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        status: "DONE",
        created_at: "2026-12-20T00:00:10Z",
        model: "gemini-4-neon-high",
        input_tokens: 1000,
        cache_read_tokens: 2000,
        output_tokens: 300,
        thinking: "PRIVATE_THINKING_TEXT",
        tool_calls: [{ name: "run_command", args: { CommandLine: "SECRET_CMD" } }],
      }),
      "{malformed-line",
      JSON.stringify({
        step_index: 2,
        source: "MODEL",
        type: "GENERIC",
        status: "DONE",
        created_at: "2026-12-20T00:00:25Z",
        exit_code: 1,
        content: "PRIVATE_TOOL_OUTPUT",
        truncated_fields: ["content"],
      }),
    ].join("\r\n");

    const parsed = await parseTranscriptText(lines, "sample.jsonl");
    const serializedTelemetry = JSON.stringify(parsed.telemetry);
    expect(serializedTelemetry).not.toContain("TOP_SECRET_USER_PROMPT");
    expect(serializedTelemetry).not.toContain("PRIVATE_THINKING_TEXT");
    expect(serializedTelemetry).not.toContain("SECRET_CMD");
    expect(serializedTelemetry).not.toContain("PRIVATE_TOOL_OUTPUT");

    expect(parsed.telemetry.malformedLines).toBe(1);
    expect(parsed.telemetry.truncatedStepCount).toBe(1);
    expect(parsed.telemetry.inputTokens).toBe(1000);
    expect(parsed.telemetry.cacheReadTokens).toBe(2000);
    expect(parsed.telemetry.outputTokens).toBe(300);
    expect(parsed.telemetry.toolCallCount).toBe(1);
    expect(parsed.telemetry.nonZeroExitCount).toBe(1);
    expect(parsed.telemetry.observedElapsedMs).toBe(25_000);
    expect(parsed.telemetry.transcriptSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(parsed.ephemeralSteps.some((s) => s.excerpt.includes("TOP_SECRET_USER_PROMPT"))).toBe(
      true,
    );
  });

  it("skips oversized lines cleanly without accumulating them", async () => {
    const huge = JSON.stringify({
      step_index: 0,
      content: "x".repeat(MAX_LINE_BYTES + 100),
    });
    const ok = JSON.stringify({ step_index: 1, type: "USER_INPUT", source: "USER_EXPLICIT" });
    const parsed = await parseTranscriptText(`${huge}\n${ok}\n`, "big.jsonl");
    expect(parsed.telemetry.skippedOversizedLines).toBe(1);
    expect(parsed.telemetry.steps).toHaveLength(1);
    expect(parsed.telemetry.steps[0].stepIndex).toBe(1);
  });
});

function chunkedStream(bytes: Uint8Array, sizes: number[]): ReadableStream<Uint8Array> {
  let offset = 0;
  let sizeIdx = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset >= bytes.byteLength) {
        controller.close();
        return;
      }
      const step = sizes[sizeIdx % sizes.length];
      sizeIdx += 1;
      const end = Math.min(offset + step, bytes.byteLength);
      controller.enqueue(bytes.slice(offset, end));
      offset = end;
    },
  });
}

describe("parseTranscriptStream", () => {
  it("handles multi-byte UTF-8 and JSON lines split across tiny chunks with progress and exact SHA-256", async () => {
    const text = [
      JSON.stringify({
        step_index: 0,
        source: "USER_EXPLICIT",
        type: "USER_INPUT",
        created_at: "2026-12-20T00:00:00Z",
        content: "日本語テスト 🚀 境界分割",
      }),
      JSON.stringify({
        step_index: 1,
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        created_at: "2026-12-20T00:00:12Z",
        model: "gemini-4-neon-high",
        input_tokens: 420,
        cache_read_tokens: 80,
        output_tokens: 55,
        tool_calls: [{ name: "read_file" }],
      }),
    ].join("\n");

    const bytes = new TextEncoder().encode(text);
    const expectedSha = createHash("sha256").update(bytes).digest("hex");
    const progress: Array<[number, number]> = [];

    const parsed = await parseTranscriptStream({
      stream: chunkedStream(bytes, [5, 7, 13, 17]),
      fileName: "stream.jsonl",
      byteSize: bytes.byteLength,
      onProgress: (read, total) => progress.push([read, total]),
    });

    expect(parsed.telemetry.transcriptSha256).toBe(expectedSha);
    expect(parsed.telemetry.byteSize).toBe(bytes.byteLength);
    expect(parsed.telemetry.malformedLines).toBe(0);
    expect(parsed.telemetry.inputTokens).toBe(420);
    expect(parsed.telemetry.cacheReadTokens).toBe(80);
    expect(parsed.telemetry.outputTokens).toBe(55);
    expect(parsed.telemetry.toolCallCount).toBe(1);
    expect(parsed.telemetry.observedElapsedMs).toBe(12_000);
    expect(parsed.ephemeralSteps[0].excerpt).toBe("日本語テスト 🚀 境界分割");
    expect(progress.length).toBeGreaterThan(1);
    expect(progress[progress.length - 1]).toEqual([bytes.byteLength, bytes.byteLength]);
  });

  it("aborts cleanly when AbortSignal is already aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    const bytes = new TextEncoder().encode('{"step_index":0}\n');

    await expect(
      parseTranscriptStream({
        stream: chunkedStream(bytes, [5]),
        fileName: "aborted.jsonl",
        byteSize: bytes.byteLength,
        signal: controller.signal,
      }),
    ).rejects.toThrow(/キャンセル/);
  });
});
