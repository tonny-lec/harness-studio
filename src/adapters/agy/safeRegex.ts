export const MAX_REGEX_PATTERN_LENGTH = 256;
export const MAX_REGEX_INPUT_LENGTH = 512;
export const MAX_QUANTIFIER_BOUND = 64;
export const MAX_GROUP_DEPTH = 6;
export const MAX_QUANTIFIERS = 12;

export type SafeMatcherResult =
  | {
      kind: "matched";
      isWildcard: boolean;
      matchSpan: { start: number; end: number };
      ambiguousPartialMatch: false;
    }
  | {
      kind: "skipped";
      ambiguousPartialMatch: boolean;
    }
  | {
      kind: "invalid_regex";
      reason: string;
    }
  | {
      kind: "unsupported_regex";
      reason: string;
    };

interface GroupFrame {
  hasQuantifier: boolean;
  hasAlternation: boolean;
}

function readQuantifierAt(
  pattern: string,
  start: number,
): { end: number; maxBound: number } | null {
  const ch = pattern[start];
  if (ch === "*" || ch === "+" || ch === "?") {
    let end = start + 1;
    if (pattern[end] === "?") {
      end += 1;
    }
    return { end, maxBound: 0 };
  }
  if (ch === "{") {
    let i = start + 1;
    let firstDigits = "";
    while (i < pattern.length && pattern[i] >= "0" && pattern[i] <= "9") {
      firstDigits += pattern[i];
      i += 1;
    }
    if (firstDigits.length === 0) {
      return null;
    }
    let maxBound = Number(firstDigits);
    if (pattern[i] === ",") {
      i += 1;
      let secondDigits = "";
      while (i < pattern.length && pattern[i] >= "0" && pattern[i] <= "9") {
        secondDigits += pattern[i];
        i += 1;
      }
      if (secondDigits.length > 0) {
        maxBound = Math.max(maxBound, Number(secondDigits));
      }
    }
    if (pattern[i] !== "}") {
      return null;
    }
    let end = i + 1;
    if (pattern[end] === "?") {
      end += 1;
    }
    return { end, maxBound };
  }
  return null;
}

export function analyzePatternSafety(
  pattern: string,
): { safe: true } | { safe: false; reason: string } {
  if (pattern.length > MAX_REGEX_PATTERN_LENGTH) {
    return {
      safe: false,
      reason: `パターン長上限 (${MAX_REGEX_PATTERN_LENGTH}文字) を超過しています。`,
    };
  }

  const stack: GroupFrame[] = [];
  let inCharClass = false;
  let totalQuantifiers = 0;
  let prevWasQuantifier = false;

  let i = 0;
  while (i < pattern.length) {
    const ch = pattern[i];

    if (ch === "\\") {
      const next = pattern[i + 1];
      if (next === undefined) {
        return { safe: true };
      }
      if (!inCharClass) {
        if (next >= "1" && next <= "9") {
          return { safe: false, reason: "後方参照 (\\1〜\\9) は安全評価の対象外です。" };
        }
        if (next === "k" && pattern[i + 2] === "<") {
          return { safe: false, reason: "名前付き後方参照 (\\k<...>) は安全評価の対象外です。" };
        }
      }
      prevWasQuantifier = false;
      i += 2;
      continue;
    }

    if (inCharClass) {
      if (ch === "]") {
        inCharClass = false;
      }
      i += 1;
      continue;
    }

    if (ch === "[") {
      inCharClass = true;
      prevWasQuantifier = false;
      i += 1;
      continue;
    }

    if (ch === "(") {
      if (pattern[i + 1] === "?") {
        const prefix2 = pattern.slice(i, i + 3);
        const prefix3 = pattern.slice(i, i + 4);
        if (prefix2 === "(?=" || prefix2 === "(?!" || prefix3 === "(?<=" || prefix3 === "(?<!") {
          return { safe: false, reason: "先読み・後読みアサーションは安全評価の対象外です。" };
        }
      }
      if (stack.length + 1 > MAX_GROUP_DEPTH) {
        return {
          safe: false,
          reason: `グループのネスト深さ上限 (${MAX_GROUP_DEPTH}) を超過しています。`,
        };
      }
      stack.push({ hasQuantifier: false, hasAlternation: false });
      prevWasQuantifier = false;
      i += 1;
      continue;
    }

    if (ch === ")") {
      const closed = stack.pop();
      prevWasQuantifier = false;
      const quant = readQuantifierAt(pattern, i + 1);
      if (quant) {
        totalQuantifiers += 1;
        if (totalQuantifiers > MAX_QUANTIFIERS) {
          return {
            safe: false,
            reason: `量指定子の数上限 (${MAX_QUANTIFIERS}) を超過しています。`,
          };
        }
        if (quant.maxBound > MAX_QUANTIFIER_BOUND) {
          return {
            safe: false,
            reason: `量指定子の上限値 (${MAX_QUANTIFIER_BOUND}) を超過しています。`,
          };
        }
        if (closed && (closed.hasQuantifier || closed.hasAlternation)) {
          return {
            safe: false,
            reason:
              "指数時間リスク（量指定子または選択 | を含むグループの繰り返し）を拒否しました。",
          };
        }
        const parent = stack[stack.length - 1];
        if (parent) {
          parent.hasQuantifier = true;
        }
        prevWasQuantifier = true;
        i = quant.end;
        continue;
      }
      if (closed) {
        const parent = stack[stack.length - 1];
        if (parent && closed.hasQuantifier) {
          parent.hasQuantifier = true;
        }
      }
      i += 1;
      continue;
    }

    if (ch === "|") {
      const top = stack[stack.length - 1];
      if (top) {
        top.hasAlternation = true;
      }
      prevWasQuantifier = false;
      i += 1;
      continue;
    }

    const quant = readQuantifierAt(pattern, i);
    if (quant) {
      if (prevWasQuantifier) {
        return {
          safe: false,
          reason: "隣接する量指定子（possessive / ネスト量指定子）は安全評価の対象外です。",
        };
      }
      totalQuantifiers += 1;
      if (totalQuantifiers > MAX_QUANTIFIERS) {
        return {
          safe: false,
          reason: `量指定子の数上限 (${MAX_QUANTIFIERS}) を超過しています。`,
        };
      }
      if (quant.maxBound > MAX_QUANTIFIER_BOUND) {
        return {
          safe: false,
          reason: `量指定子の上限値 (${MAX_QUANTIFIER_BOUND}) を超過しています。`,
        };
      }
      const top = stack[stack.length - 1];
      if (top) {
        top.hasQuantifier = true;
      }
      prevWasQuantifier = true;
      i = quant.end;
      continue;
    }

    prevWasQuantifier = false;
    i += 1;
  }

  return { safe: true };
}

export function evaluateSafeMatcher(pattern: string, input: string): SafeMatcherResult {
  if (input.length > MAX_REGEX_INPUT_LENGTH) {
    return {
      kind: "unsupported_regex",
      reason: `入力長上限 (${MAX_REGEX_INPUT_LENGTH}文字) 超過`,
    };
  }

  if (pattern === "" || pattern === "*") {
    return {
      kind: "matched",
      isWildcard: true,
      matchSpan: { start: 0, end: input.length },
      ambiguousPartialMatch: false,
    };
  }

  const safety = analyzePatternSafety(pattern);
  if (!safety.safe) {
    return { kind: "unsupported_regex", reason: safety.reason };
  }

  let exactRe: RegExp;
  let partialRe: RegExp;
  try {
    exactRe = new RegExp(`^(?:${pattern})$`);
    partialRe = new RegExp(pattern);
  } catch (err) {
    return {
      kind: "invalid_regex",
      reason: err instanceof Error ? err.message : "正規表現の構文が不正です。",
    };
  }

  if (exactRe.test(input)) {
    return {
      kind: "matched",
      isWildcard: false,
      matchSpan: { start: 0, end: input.length },
      ambiguousPartialMatch: false,
    };
  }

  const ambiguousPartialMatch = partialRe.test(input);
  return {
    kind: "skipped",
    ambiguousPartialMatch,
  };
}

export function globToSafeRegex(glob: string): string {
  let out = "";
  for (let i = 0; i < glob.length; i += 1) {
    const ch = glob[i];
    if (ch === "*") {
      out += ".*";
    } else if (/[.+?^${}()|[\]\\]/.test(ch)) {
      out += `\\${ch}`;
    } else {
      out += ch;
    }
  }
  return out;
}
