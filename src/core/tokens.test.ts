import { describe, expect, it } from "vitest";
import { TOKEN_ESTIMATOR_ID, estimateTokens, utf8ByteLength } from "./tokens.js";

describe("estimateTokens (BPE o200k_base)", () => {
  it("exposes stable estimator id and returns 0 for empty text", () => {
    expect(TOKEN_ESTIMATOR_ID).toBe("bpe-o200k_base");
    expect(estimateTokens("")).toBe(0);
  });

  it("compresses repetitive ASCII far below naive bytes/4", () => {
    const repetitive = "a".repeat(400);
    const bytes = utf8ByteLength(repetitive);
    const tokens = estimateTokens(repetitive);
    expect(bytes).toBe(400);
    expect(tokens).toBeLessThan(bytes / 4);
  });

  it("counts dense code punctuation higher than naive bytes/4", () => {
    const symbols = "{}[]:;<>()=+-*/&|!?@#%{}[]:;<>()=+-*/&|!?@#%";
    const bytes = utf8ByteLength(symbols);
    const tokens = estimateTokens(symbols);
    expect(tokens).toBeGreaterThan(bytes / 4);
  });

  it("handles Japanese mixed prose accurately", () => {
    const ja = "常時ロード系ルールの予算は 20,000 トークン上限です。";
    const tokens = estimateTokens(ja);
    expect(tokens).toBeGreaterThan(10);
    expect(tokens).toBeLessThan(utf8ByteLength(ja));
  });
});
