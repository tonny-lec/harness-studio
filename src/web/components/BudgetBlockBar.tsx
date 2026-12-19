import type { BudgetSummary } from "../../core/types.js";

interface BudgetBlockBarProps {
  budget: BudgetSummary;
  selectedItemId: string | null;
  onSelectItem: (itemId: string) => void;
}

export function BudgetBlockBar({ budget, selectedItemId, onSelectItem }: BudgetBlockBarProps) {
  const inlineSegs = budget.segments.filter((s) => s.disposition === "inline");
  const demotedSegs = budget.segments.filter((s) => s.disposition === "pointer_demoted");
  const demotedTotal = demotedSegs.reduce((acc, s) => acc + s.estimatedTokens, 0);
  const scaleMax = Math.max(budget.capTokens * 1.15, budget.estimatedUsedTokens + demotedTotal);
  const capPct = (budget.capTokens / scaleMax) * 100;

  return (
    <section className="panel-card" aria-label="Always-On Rules Budget">
      <div className="budget-header">
        <div className="budget-title-group">
          <h2 className="budget-title">Always-On Rules Budget</h2>
          <span
            className="pill pill-estimated"
            title={`BPE (${budget.estimator}) によるローカル計測。モデル固有のトークナイザとは差が生じる場合があります。左ツリー・右切断バーは実測バイト数 (24,000 B 上限) です。`}
          >
            推定 (BPE)
          </span>
        </div>
        <span className="budget-metric">
          {budget.estimatedUsedTokens.toLocaleString()} / {budget.capTokens.toLocaleString()} est.
          tokens ({budget.utilizationPercent}%)
        </span>
      </div>

      <div className="block-bar-wrap">
        <div className="block-bar-track">
          {inlineSegs.map((seg, idx) => {
            const widthPct = Math.max(1.5, (seg.estimatedTokens / scaleMax) * 100);
            const scopeClass =
              seg.scope === "global" || seg.scope === "declared_global"
                ? "global"
                : idx % 2 === 0
                  ? "ws"
                  : "ws-alt";
            return (
              <button
                key={seg.itemId}
                type="button"
                className={`block-seg ${scopeClass} ${seg.itemId === selectedItemId ? "selected" : ""}`}
                style={{ width: `${widthPct}%` }}
                title={`${seg.label} (~${seg.estimatedTokens.toLocaleString()} est. tokens · ${seg.scope})`}
                onClick={() => onSelectItem(seg.itemId)}
              >
                {widthPct >= 10 ? seg.label : ""}
              </button>
            );
          })}

          {demotedSegs.map((seg) => {
            const widthPct = Math.max(2, (seg.estimatedTokens / scaleMax) * 100);
            return (
              <button
                key={seg.itemId}
                type="button"
                className={`block-seg demoted ${seg.itemId === selectedItemId ? "selected" : ""}`}
                style={{ width: `${widthPct}%` }}
                title={`${seg.label} (~${seg.estimatedTokens.toLocaleString()} est. tokens · Pointer Demoted)`}
                onClick={() => onSelectItem(seg.itemId)}
              >
                {widthPct >= 9 ? seg.label : ""}
              </button>
            );
          })}

          <div
            className="cap-line"
            style={{ left: `${capPct}%` }}
            title={`20,000 est. tokens 上限`}
          />
        </div>
      </div>

      <div className="block-scale">
        <span>0</span>
        <span>10k</span>
        <span>20k 上限</span>
        <span>実線 = Inline · 破線 = Pointer</span>
      </div>
    </section>
  );
}
