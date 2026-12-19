import { useState } from "react";
import { ChevronRight, Info } from "lucide-react";
import type { CliPermissionDecision, HarnessSnapshot } from "../../core/types.js";
import { HooksDryRunPane } from "./HooksDryRunPane.js";
import { McpSchemaCostPane } from "./McpSchemaCostPane.js";

type SimulateSubView = "hooks" | "mcp";

interface SimulateViewProps {
  snapshot: HarnessSnapshot;
  isDemoMode: boolean;
  onRescan: () => void;
}

function decisionPillClass(decision: CliPermissionDecision): string {
  switch (decision) {
    case "deny":
      return "pill-critical";
    case "ask":
      return "pill-warning";
    case "allow":
      return "pill-verified";
    case "error":
      return "pill-critical";
    default:
      return "pill-muted";
  }
}

function decisionLabel(decision: CliPermissionDecision): string {
  switch (decision) {
    case "not_evaluated":
      return "未評価";
    case "not_found":
      return "未検出";
    case "unmatched":
      return "一致なし";
    case "error":
      return "エラー";
    default:
      return decision.toUpperCase();
  }
}

export function SimulateView({ snapshot, isDemoMode, onRescan }: SimulateViewProps) {
  const [subView, setSubView] = useState<SimulateSubView>("hooks");
  const [cliPermDecision, setCliPermDecision] = useState<CliPermissionDecision>("not_evaluated");

  return (
    <div className="simulate-shell">
      <div className="sim-subbar">
        <div className="segmented-switch" role="tablist" aria-label="Simulate subviews">
          <button
            type="button"
            role="tab"
            aria-selected={subView === "hooks"}
            className={`seg-btn ${subView === "hooks" ? "active" : ""}`}
            onClick={() => setSubView("hooks")}
          >
            Hooks Dry-Run
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subView === "mcp"}
            className={`seg-btn ${subView === "mcp" ? "active" : ""}`}
            onClick={() => setSubView("mcp")}
          >
            MCP Schema Cost
          </button>
        </div>

        {subView === "hooks" ? (
          <div
            className="boundary-strip"
            title="~/.gemini/antigravity-cli/settings.json の Deny > Ask > Allow は左ペインのトグルで明示読取できます。"
          >
            <span className="boundary-node">
              Prose <span className="boundary-tag">非決定論</span>
            </span>
            <ChevronRight size={12} className="boundary-sep" aria-hidden="true" />
            <span className="boundary-node active">
              Hooks <span className="boundary-tag">静的判定</span>
            </span>
            <ChevronRight size={12} className="boundary-sep" aria-hidden="true" />
            <span className="boundary-node">
              CLI Permissions{" "}
              <span className={`pill ${decisionPillClass(cliPermDecision)}`}>
                {decisionLabel(cliPermDecision)}
              </span>
            </span>
            <ChevronRight size={12} className="boundary-sep" aria-hidden="true" />
            <span className="boundary-node">
              Sandbox <span className="boundary-tag">実行時のみ</span>
            </span>
            <Info size={12} className="boundary-sep" aria-hidden="true" />
          </div>
        ) : (
          <div className="truth-bar">
            標準 Lazy Loading（ツール名インデックスのみ常時読込・スキーマは呼出時 / Eager
            設定時のみ全量）
          </div>
        )}
      </div>

      {subView === "hooks" ? (
        <HooksDryRunPane
          snapshot={snapshot}
          isDemoMode={isDemoMode}
          onRescan={onRescan}
          onCliDecisionChange={setCliPermDecision}
        />
      ) : (
        <McpSchemaCostPane snapshot={snapshot} isDemoMode={isDemoMode} onRescan={onRescan} />
      )}
    </div>
  );
}
