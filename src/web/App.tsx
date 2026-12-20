import { useCallback, useEffect, useState } from "react";
import type { DiagnosticFinding, HarnessSnapshot } from "../core/types.js";
import { fetchItemContent, fetchSnapshot, getSessionToken, rescanSnapshot } from "./api.js";
import { BudgetBlockBar } from "./components/BudgetBlockBar.js";
import { DiagnosticsList, type SeverityFilter } from "./components/DiagnosticsList.js";
import { EvaluateView } from "./components/EvaluateView.js";
import { HeaderBar, type WorkspaceTab } from "./components/HeaderBar.js";
import { SimulateView } from "./components/SimulateView.js";
import { SourceTreePane } from "./components/SourceTreePane.js";
import { VisualInspectorPane } from "./components/VisualInspectorPane.js";
import { DEMO_CONTENT, DEMO_SNAPSHOT } from "./demoSnapshot.js";

function pickDefaultSelection(snap: HarnessSnapshot): {
  itemId: string | null;
  findingId: string | null;
} {
  const firstCap = snap.diagnostics.find((d) => d.code === "RULE_CAP_EXCEEDED");
  if (firstCap) {
    return { itemId: firstCap.itemId, findingId: firstCap.id };
  }
  const firstDiag = snap.diagnostics[0];
  if (firstDiag) {
    return { itemId: firstDiag.itemId ?? snap.items[0]?.id ?? null, findingId: firstDiag.id };
  }
  return { itemId: snap.items[0]?.id ?? null, findingId: null };
}

export function App() {
  const hasServerToken = getSessionToken() !== null;
  const [snapshot, setSnapshot] = useState<HarnessSnapshot>(DEMO_SNAPSHOT);
  const [isDemoMode, setIsDemoMode] = useState(!hasServerToken);
  const [loading, setLoading] = useState(hasServerToken);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<WorkspaceTab>("inspect");
  const [selectedCwd, setSelectedCwd] = useState(hasServerToken ? "." : DEMO_SNAPSHOT.targetCwd);
  const [includeGlobal, setIncludeGlobal] = useState(true);
  const [severityFilter, setSeverityFilter] = useState<SeverityFilter>("all");
  const [selectedItemId, setSelectedItemId] = useState<string | null>(
    pickDefaultSelection(DEMO_SNAPSHOT).itemId,
  );
  const [selectedFindingId, setSelectedFindingId] = useState<string | null>(
    pickDefaultSelection(DEMO_SNAPSHOT).findingId,
  );

  const [contentCache, setContentCache] = useState<Record<string, string>>({});
  const [rawLoading, setRawLoading] = useState(false);
  const [rawError, setRawError] = useState<string | null>(null);

  const loadLiveSnapshot = useCallback(
    async (
      opts?:
        | { force: true; cwd: string; includeGlobal: boolean }
        | { force?: false; cwd?: string; includeGlobal?: boolean },
    ) => {
      if (!getSessionToken()) return;
      setLoading(true);
      setErrorMsg(null);
      try {
        const next = opts?.force
          ? await rescanSnapshot({
              cwd: opts.cwd,
              includeGlobal: opts.includeGlobal,
            })
          : await fetchSnapshot({
              cwd: opts?.cwd,
              includeGlobal: opts?.includeGlobal,
            });
        setSnapshot(next);
        setIsDemoMode(false);
        setSelectedCwd(next.targetCwd);
        setIncludeGlobal(next.includeGlobal);
        if (opts?.force) setContentCache({});
        const defaults = pickDefaultSelection(next);
        setSelectedItemId(defaults.itemId);
        setSelectedFindingId(defaults.findingId);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : "スキャン取得に失敗しました。");
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    if (hasServerToken) {
      void loadLiveSnapshot();
    }
  }, [hasServerToken, loadLiveSnapshot]);

  const handleSelectItem = (itemId: string) => {
    setSelectedItemId(itemId);
    const matching = snapshot.diagnostics.find((d) => d.itemId === itemId) ?? null;
    setSelectedFindingId(matching?.id ?? null);
    setRawError(null);
  };

  const handleSelectFinding = (finding: DiagnosticFinding) => {
    setSelectedFindingId(finding.id);
    if (finding.itemId) {
      setSelectedItemId(finding.itemId);
    }
    setRawError(null);
  };

  const handleRequestRawContent = async (itemId: string) => {
    if (isDemoMode) {
      setContentCache((prev) => ({
        ...prev,
        [itemId]: DEMO_CONTENT[itemId] ?? "(Demo mode: 本文サンプル未登録)",
      }));
      return;
    }
    setRawLoading(true);
    setRawError(null);
    try {
      const res = await fetchItemContent({
        id: itemId,
        cwd: snapshot.targetCwd,
        includeGlobal: snapshot.includeGlobal,
      });
      setContentCache((prev) => ({ ...prev, [itemId]: res.content }));
    } catch (err) {
      setRawError(err instanceof Error ? err.message : "本文取得に失敗しました。");
    } finally {
      setRawLoading(false);
    }
  };

  const selectedItem = snapshot.items.find((it) => it.id === selectedItemId) ?? null;
  const selectedFinding = snapshot.diagnostics.find((d) => d.id === selectedFindingId) ?? null;

  return (
    <div className="app-shell">
      <HeaderBar
        repoName={snapshot.repoName}
        targetCwd={selectedCwd}
        availableCwds={snapshot.availableCwds}
        includeGlobal={includeGlobal}
        globalAvailable={snapshot.globalAvailable}
        coverage={snapshot.coverage}
        activeTab={activeTab}
        loading={loading}
        onTabChange={setActiveTab}
        onCwdChange={(cwd) => {
          setSelectedCwd(cwd);
          void loadLiveSnapshot({ cwd, includeGlobal, force: false });
        }}
        onToggleGlobal={(next) => {
          setIncludeGlobal(next);
          void loadLiveSnapshot({ cwd: selectedCwd, includeGlobal: next, force: false });
        }}
        onRescan={() => void loadLiveSnapshot({ cwd: selectedCwd, includeGlobal, force: true })}
      />

      {isDemoMode && (
        <div className="demo-strip">
          <span>
            Demo Snapshot 表示中です。実リポジトリを検査するには{" "}
            <code className="mono">npm run serve</code> を実行してください。
          </span>
        </div>
      )}

      {errorMsg && (
        <div
          className="demo-strip"
          style={{ background: "var(--critical-bg)", color: "var(--critical-fg)" }}
        >
          <span>{errorMsg}</span>
        </div>
      )}

      {activeTab === "inspect" ? (
        <div className="workbench-grid">
          <SourceTreePane
            items={snapshot.items}
            diagnostics={snapshot.diagnostics}
            selectedItemId={selectedItemId}
            onSelectItem={handleSelectItem}
          />

          <main className="center-pane">
            <BudgetBlockBar
              budget={snapshot.budget}
              selectedItemId={selectedItemId}
              onSelectItem={handleSelectItem}
            />
            <DiagnosticsList
              diagnostics={snapshot.diagnostics}
              filter={severityFilter}
              selectedFindingId={selectedFindingId}
              onFilterChange={setSeverityFilter}
              onSelectFinding={handleSelectFinding}
            />
          </main>

          <VisualInspectorPane
            item={selectedItem}
            finding={selectedFinding}
            rawContent={selectedItem ? (contentCache[selectedItem.id] ?? null) : null}
            rawLoading={rawLoading}
            rawError={rawError}
            onRequestRawContent={(id) => void handleRequestRawContent(id)}
          />
        </div>
      ) : activeTab === "simulate" ? (
        <SimulateView
          snapshot={snapshot}
          isDemoMode={isDemoMode}
          onRescan={() => void loadLiveSnapshot({ cwd: selectedCwd, includeGlobal, force: true })}
        />
      ) : (
        <EvaluateView
          snapshot={snapshot}
          isDemoMode={isDemoMode}
          onRescan={() => void loadLiveSnapshot({ cwd: selectedCwd, includeGlobal, force: true })}
        />
      )}
    </div>
  );
}
