import { countTokens } from "gpt-tokenizer/encoding/o200k_base";

export const TOKEN_ESTIMATOR_ID = "bpe-o200k_base";

/**
 * Counts tokens offline using the BPE `o200k_base` vocabulary.
 * Still labeled `estimated` in the UI because model-specific tokenizers
 * (e.g., Gemini SentencePiece) can differ slightly.
 */
export function estimateTokens(text: string): number {
  if (text.length === 0) return 0;
  return countTokens(text);
}

export function utf8ByteLength(text: string): number {
  return Buffer.byteLength(text, "utf8");
}

export interface TruncationResult {
  retainedText: string;
  retainedBytes: number;
  truncatedBytes: number;
  truncated: boolean;
}

/**
 * Simulates line-boundary truncation at `capBytes` UTF-8 bytes.
 */
export function truncateAtLineBoundary(text: string, capBytes: number): TruncationResult {
  const totalBytes = utf8ByteLength(text);
  if (totalBytes <= capBytes) {
    return {
      retainedText: text,
      retainedBytes: totalBytes,
      truncatedBytes: 0,
      truncated: false,
    };
  }

  const lines = text.split("\n");
  let used = 0;
  const kept: string[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = i < lines.length - 1 ? `${lines[i]}\n` : lines[i];
    const lineBytes = utf8ByteLength(line);
    if (used + lineBytes > capBytes) {
      break;
    }
    kept.push(line);
    used += lineBytes;
  }

  return {
    retainedText: kept.join(""),
    retainedBytes: used,
    truncatedBytes: totalBytes - used,
    truncated: true,
  };
}
