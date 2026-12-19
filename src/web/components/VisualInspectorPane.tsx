import { useState, useEffect } from "react";
import { Copy, ClipboardList, Check } from "lucide-react";
import type { DiagnosticFinding, HarnessItem, PrecedenceSlot } from "../../core/types.js";

interface VisualInspectorPaneProps {
  item: HarnessItem | null;
  finding: DiagnosticFinding | null;
  rawContent: string | null;
  rawLoading: boolean;
  rawError: string | null;
  onRequestRawContent: (itemId: string) => void;
}

function slotLabel(layer: PrecedenceSlot): string {
  switch (layer) {
    case "workspace":
      return "Workspace";
    case "declared_workspace":
      return "JSON";
    case "global":
      return "Global";
    case "builtin":
      return "Built-in";
  }
}

function formatKb(bytes: number): string {
  return `${(bytes / 1000).toFixed(1)} KB`;
}

function IncludeCutlineChart({ item }: { item: HarnessItem }) {
  const included = item.includeSegments.filter((s) => s.status === "included");
  const nonIncluded = item.includeSegments.filter((s) => s.status !== "included");
  const cap = item.capBytes ?? 24_000;
  const total = item.expandedBytes ?? included.reduce((sum, s) => sum + s.bytes, 0);
  const scaleMax = Math.max(cap * 1.12, total);
  const capLeftPct = (cap / scaleMax) * 100;

  let cursorBytes = 0;
  const renderedBars: Array<{
    key: string;
    label: string;
    kind: "root" | "child" | "overflow";
    widthPct: number;
    title: string;
  }> = [];

  for (const seg of included) {
    const start = cursorBytes;
    const end = start + seg.bytes;
    const baseKind: "root" | "child" = seg.depth === 0 ? "root" : "child";
    if (start >= cap) {
      renderedBars.push({
        key: `${seg.displayPath}_${start}_ov`,
        label: formatKb(seg.bytes),
        kind: "overflow",
        widthPct: (seg.bytes / scaleMax) * 100,
        title: `${seg.displayPath} (${seg.bytes.toLocaleString()} B · 切り詰め)`,
      });
    } else if (end > cap) {
      const kept = cap - start;
      const cut = end - cap;
      renderedBars.push({
        key: `${seg.displayPath}_${start}_in`,
        label: seg.label === "root" ? formatKb(kept) : seg.label,
        kind: baseKind,
        widthPct: (kept / scaleMax) * 100,
        title: `${seg.displayPath} (保持 ${kept.toLocaleString()} B)`,
      });
      renderedBars.push({
        key: `${seg.displayPath}_${start}_ov`,
        label: `${formatKb(cut)} 切捨`,
        kind: "overflow",
        widthPct: (cut / scaleMax) * 100,
        title: `24,000 B 上限超過で切り詰め (${cut.toLocaleString()} B)`,
      });
    } else {
      renderedBars.push({
        key: `${seg.displayPath}_${start}_in`,
        label: seg.label === "root" ? formatKb(seg.bytes) : seg.label,
        kind: baseKind,
        widthPct: (seg.bytes / scaleMax) * 100,
        title: `${seg.displayPath} (${seg.bytes.toLocaleString()} B)`,
      });
    }
    cursorBytes = end;
  }

  return (
    <section className="inspector-section">
      <h3 className="section-title">@include 展開 (24,000 B 上限)</h3>
      <div className="cutline-wrap">
        <div className="cutline-bar">
          {renderedBars.map((bar) => (
            <div
              key={bar.key}
              className={`cutline-seg ${bar.kind}`}
              style={{ width: `${Math.max(2, bar.widthPct)}%` }}
              title={bar.title}
            >
              {bar.widthPct >= 14 ? bar.label : ""}
            </div>
          ))}
        </div>
        <div className="cutline-marker" style={{ left: `${capLeftPct}%` }} />
      </div>
      <div className="cutline-axis">
        <span>0</span>
        <span>12 KB</span>
        <span style={{ color: item.truncated ? "var(--critical)" : undefined }}>24,000 B 上限</span>
        <span>{total.toLocaleString()} B</span>
      </div>

      {nonIncluded.map((seg) => (
        <div key={`${seg.status}_${seg.rawPath}`} className="blocked-ref-row">
          <span className="mono" style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
            {seg.status === "blocked" ? "✕" : seg.status === "cycle" ? "↻" : "?"} {seg.rawPath}
          </span>
          <span className={seg.status === "blocked" ? "micro-tag blocked" : "micro-tag crit"}>
            {seg.status === "blocked"
              ? "Blocked · 許可ルート外"
              : seg.status === "cycle"
                ? "循環参照"
                : "参照切れ"}
          </span>
        </div>
      ))}
    </section>
  );
}

export function VisualInspectorPane({
  item,
  finding,
  rawContent,
  rawLoading,
  rawError,
  onRequestRawContent,
}: VisualInspectorPaneProps) {
  const [rawOpen, setRawOpen] = useState(false);
  const [copiedKind, setCopiedKind] = useState<"path" | "guide" | null>(null);

  useEffect(() => {
    setRawOpen(false);
    setCopiedKind(null);
  }, [item?.id, finding?.id]);

  if (!item && !finding) {
    return (
      <aside className="right-pane" aria-label="Inspector">
        <div className="empty-state">左ツリーまたは診断行を選択してください。</div>
      </aside>
    );
  }

  const displayPath = finding?.targetPath ?? item?.displayPath ?? "";
  const fixGuide =
    finding?.fixGuide ??
    item?.resolutionReason ??
    "リポジトリ内の実ファイルをエディタで開いて確認してください。";

  const copyText = async (kind: "path" | "guide", text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKind(kind);
      window.setTimeout(() => setCopiedKind(null), 1500);
    } catch {
      setCopiedKind(null);
    }
  };

  const handleToggleRaw = () => {
    if (!item || !item.hasRawContent) return;
    const next = !rawOpen;
    setRawOpen(next);
    if (next && rawContent === null && !rawLoading) {
      onRequestRawContent(item.id);
    }
  };

  return (
    <aside className="right-pane" aria-label="Inspector">
      <div className="inspector-head">
        <h2 className="inspector-path">{displayPath}</h2>
        <div className="inspector-pills">
          {finding && (
            <span className={`pill pill-${finding.severity}`}>
              {finding.severity === "critical"
                ? "Critical"
                : finding.severity === "warning"
                  ? "Warning"
                  : "Trim"}
            </span>
          )}
          {item?.truncated && (
            <span className="pill pill-critical tabular" title="UTF-8 実測バイト数 (24,000 B 上限)">
              切り詰め ({item.expandedBytes?.toLocaleString()} / {item.capBytes?.toLocaleString()}{" "}
              B)
            </span>
          )}
          {item?.expandedBytes !== null && item && !item.truncated && item.category === "rule" && (
            <span className="pill pill-muted tabular" title="UTF-8 実測バイト数 (24,000 B 上限)">
              {item.expandedBytes.toLocaleString()} / {(item.capBytes ?? 24_000).toLocaleString()} B
            </span>
          )}
          <span className="pill pill-verified">実測</span>
          {item?.estimatedTokens !== null && item && (
            <span
              className="pill pill-estimated tabular"
              title="BPE (o200k_base) によるローカル推定トークン数"
            >
              ~{item.estimatedTokens.toLocaleString()} est. tokens
            </span>
          )}
        </div>
      </div>

      {item && (
        <section className="inspector-section">
          <h3 className="section-title">Precedence</h3>
          <div className="precedence-lane">
            {item.precedenceLane.map((step, i) => (
              <div key={step.layer} style={{ display: "contents" }}>
                <div
                  className={`lane-slot ${step.state === "absent" ? "" : step.state}`}
                  title={step.note ?? `${slotLabel(step.layer)}: ${step.state}`}
                >
                  {step.state === "active" ? "● " : ""}
                  {slotLabel(step.layer)}
                </div>
                {i < item.precedenceLane.length - 1 && (
                  <span className="lane-arrow" aria-hidden="true">
                    →
                  </span>
                )}
              </div>
            ))}
          </div>
          <p className="meta-line">
            {item.disclosure} · {item.resolutionReason}
          </p>
        </section>
      )}

      {item && item.category === "rule" && item.includeSegments.length > 0 && (
        <IncludeCutlineChart item={item} />
      )}

      {item && item.mcpMeta && (
        <section className="inspector-section">
          <h3 className="section-title">MCP Metadata (Read-Only)</h3>
          <p className="meta-line mono">
            transport: {item.mcpMeta.transport}
            {item.mcpMeta.endpointHost ? ` · host: ${item.mcpMeta.endpointHost}` : ""}
          </p>
          <div className="env-chip-list">
            {item.mcpMeta.envKeys.length === 0 ? (
              <span className="pill pill-muted">env keys: なし</span>
            ) : (
              item.mcpMeta.envKeys.map((k) => (
                <span key={k} className="pill pill-muted mono">
                  ENV: {k}
                </span>
              ))
            )}
          </div>
        </section>
      )}

      {item && item.hookMeta && (
        <section className="inspector-section">
          <h3 className="section-title">Hook Events</h3>
          <div className="env-chip-list">
            {item.hookMeta.events.map((ev) => (
              <span key={ev} className="pill pill-muted mono">
                {ev}
              </span>
            ))}
            <span className="pill pill-muted">handlers: {item.hookMeta.handlerCount}</span>
          </div>
        </section>
      )}

      <section className="fix-box">
        <h3 className="section-title">Action (Read-Only)</h3>
        <p className="fix-text">{fixGuide}</p>
        <div className="action-pair">
          <button
            type="button"
            className="btn-secondary"
            onClick={() => copyText("path", displayPath)}
          >
            {copiedKind === "path" ? (
              <Check size={13} aria-hidden="true" />
            ) : (
              <Copy size={13} aria-hidden="true" />
            )}
            {copiedKind === "path" ? "コピー済" : "パスをコピー"}
          </button>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => copyText("guide", fixGuide)}
          >
            {copiedKind === "guide" ? (
              <Check size={13} aria-hidden="true" />
            ) : (
              <ClipboardList size={13} aria-hidden="true" />
            )}
            {copiedKind === "guide" ? "コピー済" : "修正ガイドをコピー"}
          </button>
        </div>
      </section>

      {item && item.hasRawContent && (
        <section className="raw-accordion">
          <button
            type="button"
            className="accordion-trigger"
            aria-expanded={rawOpen}
            onClick={handleToggleRaw}
          >
            <span>
              {rawOpen ? "▼" : "▶"} 本文を表示 (On-Demand
              {item.bytes !== null ? ` · ${formatKb(item.bytes)}` : ""})
            </span>
          </button>
          {rawOpen && (
            <pre className="raw-pre">
              {rawLoading
                ? "読み込み中..."
                : rawError
                  ? rawError
                  : (rawContent ?? "(本文が空です)")}
            </pre>
          )}
        </section>
      )}
    </aside>
  );
}
