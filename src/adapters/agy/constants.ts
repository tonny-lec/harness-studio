export const AGY_ADAPTER_ID = "agy";
export const AGY_RULE_FILE_CAP_BYTES = 24_000;
export const AGY_RULES_BUDGET_TOKENS = 20_000;
export const AGY_BUDGET_WARN_RATIO = 0.75;
export const AGY_SKILL_TRIM_BYTES = 6_000;
export const AGY_MAX_INCLUDE_DEPTH = 6;
export const AGY_MAX_MANIFEST_DEPTH = 5;

export const AGY_CUSTOMIZATION_DIRS = [".agents", ".agent", "_agents", "_agent"] as const;
export const AGY_RULE_FILENAMES = ["AGENTS.md", "GEMINI.md"] as const;

export const AGY_HOOK_EVENTS = [
  "SessionStart",
  "PreToolUse",
  "PostToolUse",
  "PreInvocation",
  "PostInvocation",
  "Stop",
] as const;

export type AgyHookEvent = (typeof AGY_HOOK_EVENTS)[number];

export const AGY_HOOK_EVENT_SET: ReadonlySet<string> = new Set<string>(AGY_HOOK_EVENTS);
export const AGY_MATCHER_EVENTS: ReadonlySet<string> = new Set<string>([
  "PreToolUse",
  "PostToolUse",
]);
