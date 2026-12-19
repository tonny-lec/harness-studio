interface PlannedPhaseViewProps {
  phase: "simulate" | "evaluate";
}

export function PlannedPhaseView({ phase }: PlannedPhaseViewProps) {
  const isSim = phase === "simulate";
  return (
    <main className="planned-view">
      <div className="planned-card">
        <span className="pill pill-trim" style={{ alignSelf: "flex-start" }}>
          {isSim ? "Phase 2" : "Phase 3"}
        </span>
        <h2 style={{ margin: 0, fontSize: 18 }}>
          {isSim
            ? "Simulate — 権限・Hooks・MCP ドライラン"
            : "Evaluate — Eval・エラー分析・A/B 比較"}
        </h2>
        <p style={{ margin: 0, color: "var(--on-surface-variant)", fontSize: 13 }}>
          {isSim
            ? "Phase 1 で解決した実効ハーネスに対して、候補ツール呼び出しがどのイベント・matcher・ルールに一致するかを完全静的にドライランする機能を追加予定です。"
            : "Phase 1 のスナップショットをリポジトリ状態に固定し、明示インポートしたセッションログのエラー分析（Open Coding）と変更前後の A/B 比較を追加予定です。"}
        </p>
      </div>
    </main>
  );
}
