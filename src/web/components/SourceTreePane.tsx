import { useEffect, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import type { DiagnosticFinding, DiagnosticSeverity, HarnessItem } from "../../core/types.js";

type GroupKey = "rules" | "skills" | "plugins_hooks" | "mcp";

const AUTO_COLLAPSE_THRESHOLD = 8;

interface SourceTreePaneProps {
  items: HarnessItem[];
  diagnostics: DiagnosticFinding[];
  selectedItemId: string | null;
  onSelectItem: (itemId: string) => void;
}

function getGroupKey(item: HarnessItem): GroupKey {
  switch (item.category) {
    case "rule":
    case "coexisting":
      return "rules";
    case "skill":
      return "skills";
    case "plugin":
    case "hook":
      return "plugins_hooks";
    case "mcp":
      return "mcp";
  }
}

function highestSeverity(
  item: HarnessItem,
  diagMap: ReadonlyMap<string, DiagnosticFinding>,
): DiagnosticSeverity | null {
  let rank = 99;
  let best: DiagnosticSeverity | null = null;
  for (const dId of item.diagnosticIds) {
    const d = diagMap.get(dId);
    if (!d) continue;
    const r = d.severity === "critical" ? 0 : d.severity === "warning" ? 1 : 2;
    if (r < rank) {
      rank = r;
      best = d.severity;
    }
  }
  return best;
}

function RuleBullet({ item }: { item: HarnessItem }) {
  if (item.status === "blocked") {
    return <span className="micro-tag blocked">✕ Blocked</span>;
  }
  if (item.status === "pointer_demoted") {
    return <span className="micro-tag">⊘ Pointer</span>;
  }
  if (item.capBytes === null || item.expandedBytes === null) {
    return null;
  }
  // Map 0..30,000 B across the 64px mini bullet track; cap hairline sits at 24,000 / 30,000 = 80%.
  const scaleMax = item.capBytes * 1.25;
  const capPos = 80;
  const widthPct = Math.min(100, Math.max(4, (item.expandedBytes / scaleMax) * 100));
  const isOverflow = item.expandedBytes > item.capBytes;
  return (
    <span
      className="mini-bullet"
      title={`${item.expandedBytes.toLocaleString()} / ${item.capBytes.toLocaleString()} B`}
    >
      <span
        className={`mini-bullet-fill ${isOverflow ? "overflow" : ""}`}
        style={{ width: `${widthPct}%`, display: "block" }}
      />
      <span className="mini-bullet-cap" style={{ left: `${capPos}%` }} />
    </span>
  );
}

function RowRightIndicator({ item }: { item: HarnessItem }) {
  if (item.category === "rule") {
    return <RuleBullet item={item} />;
  }
  if (item.category === "coexisting") {
    return <span className="micro-tag">併存</span>;
  }
  if (item.status === "disabled") {
    return <span className="micro-tag">Off</span>;
  }
  if (item.status === "shadowed") {
    return <span className="micro-tag">Shadowed</span>;
  }
  if (item.status === "blocked") {
    return <span className="micro-tag blocked">Blocked</span>;
  }
  if (item.status === "error") {
    return (
      <span className="micro-tag crit">
        {item.mcpMeta?.transport === "legacy_sse" ? "非対応" : "Crit"}
      </span>
    );
  }
  if (item.category === "mcp" && item.mcpMeta) {
    const label =
      item.mcpMeta.transport === "stdio"
        ? "Stdio"
        : item.mcpMeta.transport === "streamable_http"
          ? "HTTP"
          : "";
    return label ? <span className="micro-tag">{label}</span> : null;
  }
  return null;
}

export function SourceTreePane({
  items,
  diagnostics,
  selectedItemId,
  onSelectItem,
}: SourceTreePaneProps) {
  const diagMap = new Map(diagnostics.map((d) => [d.id, d]));
  const [manualOverrides, setManualOverrides] = useState<Partial<Record<GroupKey, boolean>>>({});

  const rules = items.filter((i) => i.category === "rule" || i.category === "coexisting");
  const skills = items.filter((i) => i.category === "skill");
  const pluginsAndHooks = items.filter((i) => i.category === "plugin" || i.category === "hook");
  const mcps = items.filter((i) => i.category === "mcp");

  useEffect(() => {
    if (!selectedItemId) return;
    const target = items.find((i) => i.id === selectedItemId);
    if (!target) return;
    const key = getGroupKey(target);
    setManualOverrides((prev) => (prev[key] === true ? { ...prev, [key]: false } : prev));
  }, [selectedItemId, items]);

  const toggleGroup = (key: GroupKey, currentlyCollapsed: boolean) => {
    setManualOverrides((prev) => ({ ...prev, [key]: !currentlyCollapsed }));
  };

  const renderGroup = (key: GroupKey, title: string, groupItems: HarnessItem[]) => {
    if (groupItems.length === 0) return null;
    const hasSelected = selectedItemId !== null && groupItems.some((i) => i.id === selectedItemId);
    const defaultCollapsed =
      key !== "rules" && groupItems.length > AUTO_COLLAPSE_THRESHOLD && !hasSelected;
    const isCollapsed = manualOverrides[key] ?? defaultCollapsed;

    let critCount = 0;
    let warnCount = 0;
    let blockedCount = 0;
    for (const item of groupItems) {
      if (item.status === "blocked") {
        blockedCount += 1;
        continue;
      }
      const sev = highestSeverity(item, diagMap);
      if (sev === "critical") critCount += 1;
      else if (sev === "warning") warnCount += 1;
    }

    return (
      <section className="source-group">
        <button
          type="button"
          className="group-toggle"
          aria-expanded={!isCollapsed}
          onClick={() => toggleGroup(key, isCollapsed)}
        >
          <span className="group-toggle-left">
            {isCollapsed ? (
              <ChevronRight size={13} aria-hidden="true" />
            ) : (
              <ChevronDown size={13} aria-hidden="true" />
            )}
            <span>
              {title} ({groupItems.length})
            </span>
          </span>
          {(critCount > 0 || warnCount > 0 || blockedCount > 0) && (
            <span className="group-anomaly-counts">
              {critCount > 0 && (
                <span className="group-anomaly-item" title={`Critical ${critCount}件`}>
                  <span className="sev-dot critical" aria-hidden="true" />
                  {critCount}
                </span>
              )}
              {warnCount > 0 && (
                <span className="group-anomaly-item" title={`Warning ${warnCount}件`}>
                  <span className="sev-dot warning" aria-hidden="true" />
                  {warnCount}
                </span>
              )}
              {blockedCount > 0 && (
                <span className="group-anomaly-item" title={`Blocked ${blockedCount}件`}>
                  <span className="sev-dot partial" aria-hidden="true" />
                  {blockedCount}
                </span>
              )}
            </span>
          )}
        </button>
        {!isCollapsed &&
          groupItems.map((item) => {
            const sev = highestSeverity(item, diagMap);
            const dotClass = item.status === "blocked" ? "partial" : sev !== null ? sev : null;
            const isSelected = item.id === selectedItemId;
            const isMuted =
              item.status === "disabled" ||
              item.status === "pointer_demoted" ||
              item.status === "shadowed";
            return (
              <button
                key={item.id}
                type="button"
                className={`source-row ${isSelected ? "selected" : ""} ${item.status === "blocked" ? "blocked" : ""} ${isMuted ? "muted" : ""}`}
                title={`${item.displayPath} (${item.scope})`}
                onClick={() => onSelectItem(item.id)}
              >
                <span className="source-row-left">
                  <span className="dot-slot">
                    {dotClass && <span className={`sev-dot ${dotClass}`} aria-hidden="true" />}
                  </span>
                  <span className="source-name">{item.shortPath}</span>
                </span>
                <RowRightIndicator item={item} />
              </button>
            );
          })}
      </section>
    );
  };

  return (
    <aside className="left-pane" aria-label="Sources">
      <h2 className="pane-heading">Sources</h2>
      {items.length === 0 ? (
        <div className="empty-state">対象の設定ファイルが見つかりませんでした。</div>
      ) : (
        <>
          {renderGroup("rules", "Rules", rules)}
          {renderGroup("skills", "Skills", skills)}
          {renderGroup("plugins_hooks", "Plugins & Hooks", pluginsAndHooks)}
          {renderGroup("mcp", "MCP", mcps)}
        </>
      )}
    </aside>
  );
}
