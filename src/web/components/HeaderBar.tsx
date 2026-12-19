import { RefreshCw, Terminal, AlertTriangle } from "lucide-react";
import type { CoverageSummary } from "../../core/types.js";

export type WorkspaceTab = "inspect" | "simulate" | "evaluate";

interface HeaderBarProps {
  repoName: string;
  targetCwd: string;
  availableCwds: string[];
  includeGlobal: boolean;
  globalAvailable: boolean;
  coverage: CoverageSummary;
  activeTab: WorkspaceTab;
  loading: boolean;
  onTabChange: (tab: WorkspaceTab) => void;
  onCwdChange: (cwd: string) => void;
  onToggleGlobal: (next: boolean) => void;
  onRescan: () => void;
}

export function HeaderBar({
  repoName,
  targetCwd,
  availableCwds,
  includeGlobal,
  globalAvailable,
  coverage,
  activeTab,
  loading,
  onTabChange,
  onCwdChange,
  onToggleGlobal,
  onRescan,
}: HeaderBarProps) {
  return (
    <header className="header-bar">
      <div className="header-group">
        <span className="brand">
          <Terminal size={16} className="brand-icon" aria-hidden="true" />
          Harness Studio
        </span>
        <span style={{ color: "var(--outline-variant)" }}>/</span>
        <span className="repo-pill">{repoName}</span>

        <nav className="tab-strip" aria-label="Workspace modes">
          <button
            type="button"
            className={`tab-btn ${activeTab === "inspect" ? "active" : ""}`}
            aria-current={activeTab === "inspect" ? "page" : undefined}
            onClick={() => onTabChange("inspect")}
          >
            Inspect
          </button>
          <button
            type="button"
            className={`tab-btn ${activeTab === "simulate" ? "active" : ""}`}
            aria-current={activeTab === "simulate" ? "page" : undefined}
            onClick={() => onTabChange("simulate")}
          >
            Simulate
            <span className="phase-tag">Phase 2</span>
          </button>
          <button
            type="button"
            className={`tab-btn ${activeTab === "evaluate" ? "active" : ""}`}
            aria-current={activeTab === "evaluate" ? "page" : undefined}
            onClick={() => onTabChange("evaluate")}
          >
            Evaluate
            <span className="phase-tag">Phase 3</span>
          </button>
        </nav>
      </div>

      <div className="header-group">
        <label className="cwd-control">
          <span>CWD:</span>
          <select
            className="cwd-select"
            aria-label="Target CWD"
            value={targetCwd}
            onChange={(e) => onCwdChange(e.target.value)}
          >
            {availableCwds.map((dir) => (
              <option key={dir} value={dir}>
                {dir}
              </option>
            ))}
          </select>
        </label>

        <button
          type="button"
          className="toggle-switch"
          role="switch"
          aria-checked={includeGlobal}
          disabled={!globalAvailable}
          title={
            globalAvailable
              ? "~/.gemini/config のスキャンを切り替え"
              : "~/.gemini/config が見つかりません"
          }
          onClick={() => onToggleGlobal(!includeGlobal)}
          style={{ border: "none", background: "transparent", padding: 0 }}
        >
          <span
            className={`toggle-track ${includeGlobal ? "on" : ""} ${!globalAvailable ? "disabled" : ""}`}
          >
            <span className="toggle-thumb" />
          </span>
          <span className="mono" style={{ fontSize: 12 }}>
            Global (~/.gemini/config)
          </span>
        </button>

        {coverage.status === "partial" && (
          <span
            className="pill pill-partial"
            title={coverage.notes.join("\n") || "一部外部パスがブロックされました"}
          >
            <AlertTriangle size={11} aria-hidden="true" />
            部分 ({coverage.blockedCount})
          </span>
        )}

        <button type="button" className="btn-rescan" disabled={loading} onClick={onRescan}>
          <RefreshCw size={12} aria-hidden="true" />
          Rescan
        </button>
      </div>
    </header>
  );
}
