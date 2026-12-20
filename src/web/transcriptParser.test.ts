import { describe, expect, it } from "vitest";
import { MAX_LINE_BYTES, parseTranscriptText } from "./transcriptParser.js";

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
