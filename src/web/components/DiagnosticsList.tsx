import type { DiagnosticFinding, DiagnosticSeverity } from "../../core/types.js";

export type SeverityFilter = "all" | DiagnosticSeverity;

interface DiagnosticsListProps {
  diagnostics: DiagnosticFinding[];
  filter: SeverityFilter;
  selectedFindingId: string | null;
  onFilterChange: (filter: SeverityFilter) => void;
  onSelectFinding: (finding: DiagnosticFinding) => void;
}

function severityGlyph(sev: DiagnosticSeverity): string {
  switch (sev) {
    case "critical":
      return "●";
    case "warning":
      return "▲";
    case "trim":
      return "◆";
  }
}

export function DiagnosticsList({
  diagnostics,
  filter,
  selectedFindingId,
  onFilterChange,
  onSelectFinding,
}: DiagnosticsListProps) {
  const counts = {
    all: diagnostics.length,
    critical: diagnostics.filter((d) => d.severity === "critical").length,
    warning: diagnostics.filter((d) => d.severity === "warning").length,
    trim: diagnostics.filter((d) => d.severity === "trim").length,
  };

  const visible = filter === "all" ? diagnostics : diagnostics.filter((d) => d.severity === filter);

  return (
    <section aria-label="Diagnostics">
      <div className="diag-header">
        <h2 className="budget-title">Diagnostics</h2>
        <div className="filter-chips" role="group" aria-label="診断フィルタ">
          {(["all", "critical", "warning", "trim"] as const).map((key) => {
            const label =
              key === "all"
                ? `All ${counts.all}`
                : key === "critical"
                  ? `Critical ${counts.critical}`
                  : key === "warning"
                    ? `Warning ${counts.warning}`
                    : `Trim ${counts.trim}`;
            return (
              <button
                key={key}
                type="button"
                className={`filter-chip ${filter === key ? "active" : ""}`}
                aria-pressed={filter === key}
                onClick={() => onFilterChange(key)}
              >
                {label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="diag-table">
        {visible.length === 0 ? (
          <div className="empty-state">該当する診断事項はありません。</div>
        ) : (
          visible.map((finding) => (
            <button
              key={finding.id}
              type="button"
              className={`diag-row ${finding.id === selectedFindingId ? "selected" : ""}`}
              onClick={() => onSelectFinding(finding)}
            >
              <span className={`sev-shape ${finding.severity}`} aria-hidden="true">
                {severityGlyph(finding.severity)}
              </span>
              <span className="diag-title">{finding.title}</span>
              <span className="diag-path">{finding.targetPath}</span>
              <span className="diag-right">
                {finding.metricLabel && (
                  <span className="micro-tag tabular">{finding.metricLabel}</span>
                )}
                <span
                  className={`pill ${finding.precision === "verified" ? "pill-verified" : "pill-estimated"}`}
                >
                  {finding.precision === "verified" ? "実測" : "推定"}
                </span>
              </span>
            </button>
          ))
        )}
      </div>
    </section>
  );
}
