import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import { StreamingSha256, sha256Utf8 } from "./streamingSha256.js";

function nodeSha256(input: string | Uint8Array): string {
  return crypto.createHash("sha256").update(input).digest("hex");
}

describe("StreamingSha256", () => {
  it("matches node:crypto across empty, boundary, and UTF-8 strings", () => {
    const vectors = [
      "",
      "abc",
      "a".repeat(55),
      "a".repeat(56),
      "a".repeat(64),
      "a".repeat(128),
      "日本語テキストと絵文字🚀を含む境界テスト\n".repeat(10),
    ];
    for (const v of vectors) {
      expect(sha256Utf8(v)).toBe(nodeSha256(v));
    }
  });

  it("matches node:crypto across arbitrary chunk splits", () => {
    const full = new TextEncoder().encode("0123456789abcdef".repeat(37));
    const hasher = new StreamingSha256();
    const sizes = [1, 3, 7, 15, 31, 63, 64, 65, 19];
    let offset = 0;
    let idx = 0;
    while (offset < full.byteLength) {
      const take = Math.min(sizes[idx % sizes.length], full.byteLength - offset);
      hasher.update(full.subarray(offset, offset + take));
      offset += take;
      idx += 1;
    }
    expect(hasher.digestHex()).toBe(nodeSha256(full));
  });
});
