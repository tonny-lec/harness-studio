import { describe, expect, it } from "vitest";
import { evaluateSafeMatcher, globToSafeRegex } from "./safeRegex.js";

describe("safeRegex", () => {
  it("matches wildcards and valid Antigravity patterns", () => {
    expect(evaluateSafeMatcher("", "run_command").kind).toBe("matched");
    expect(evaluateSafeMatcher("*", "edit_file").kind).toBe("matched");
    expect(evaluateSafeMatcher("run_command|view_file", "run_command")).toMatchObject({
      kind: "matched",
      isWildcard: false,
      ambiguousPartialMatch: false,
    });
    expect(evaluateSafeMatcher("browser_.*", "browser_navigate").kind).toBe("matched");
    expect(evaluateSafeMatcher("npm run (build|lint|test)", "npm run test").kind).toBe("matched");
  });

  it("distinguishes partial-only match ambiguity from exact match", () => {
    const res = evaluateSafeMatcher("run", "run_command");
    expect(res).toEqual({ kind: "skipped", ambiguousPartialMatch: true });

    const miss = evaluateSafeMatcher("edit_file", "run_command");
    expect(miss).toEqual({ kind: "skipped", ambiguousPartialMatch: false });
  });

  it("reports syntax errors as invalid_regex", () => {
    const res = evaluateSafeMatcher("[unclosed", "run_command");
    expect(res.kind).toBe("invalid_regex");
  });

  it("rejects adversarial ReDoS and unsupported patterns quickly", () => {
    const badPatterns = [
      "(a+)+$",
      "(a|aa)+$",
      "([a-zA-Z]+)*$",
      "(foo)\\1",
      "(?=foo)foo",
      "(?!bar)foo",
      "(?<=a)b",
      "a{1,10000}",
      "a".repeat(300),
    ];
    for (const pat of badPatterns) {
      const start = Date.now();
      const res = evaluateSafeMatcher(pat, "a".repeat(60));
      expect(res.kind).toBe("unsupported_regex");
      expect(Date.now() - start).toBeLessThan(100);
    }
  });

  it("converts globs safely", () => {
    const re = globToSafeRegex("rm -rf *");
    expect(evaluateSafeMatcher(re, "rm -rf dist").kind).toBe("matched");
    expect(evaluateSafeMatcher(re, "rm dist").kind).toBe("skipped");
    const literal = globToSafeRegex("foo.bar(baz)*");
    expect(evaluateSafeMatcher(literal, "foo.bar(baz)123").kind).toBe("matched");
    expect(evaluateSafeMatcher(literal, "fooXbar(baz)123").kind).toBe("skipped");
  });
});
