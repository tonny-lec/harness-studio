import { type ChangeEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, ChevronRight, Copy, Upload } from "lucide-react";
import type { HarnessSnapshot, McpSchemaCostResponse } from "../../core/types.js";
import { StaleSnapshotError, simulateMcpTaxApi } from "../api.js";
import { DEMO_MCP_TOOLS_LIST, buildDemoMcpCost } from "../demoSnapshot.js";

interface McpSchemaCostPaneProps {
  snapshot: HarnessSnapshot;
  isDemoMode: boolean;
  onRescan: () => void;
}

export function McpSchemaCostPane({ snapshot, isDemoMode, onRescan }: McpSchemaCostPaneProps) {
  const mcpServers = useMemo(
    () => snapshot.items.filter((it) => it.category === "mcp"),
    [snapshot.items],
  );
  const [selectedServerId, setSelectedServerId] = useState<string | null>(
    mcpServers.find((s) => s.status !== "error")?.id ?? mcpServers[0]?.id ?? null,
  );
  const [importedJsonByServer, setImportedJsonByServer] = useState<Record<string, unknown>>(() =>
    isDemoMode && mcpServers[0]
      ? {
          [mcpServers.find((s) => s.name === "remote-docs")?.id ?? mcpServers[0].id]:
            DEMO_MCP_TOOLS_LIST,
        }
      : {},
  );
  const [excludedByServer, setExcludedByServer] = useState<Record<string, string[]>>(() =>
    isDemoMode && mcpServers[0]
      ? {
          [mcpServers.find((s) => s.name === "remote-docs")?.id ?? mcpServers[0].id]: [
            "search_documents",
            "query_analytics",
            "bulk_export",
          ],
        }
      : {},
  );
  const [costResult, setCostResult] = useState<McpSchemaCostResponse | null>(null);
  const [selectedToolName, setSelectedToolName] = useState<string | null>(null);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState("");
  const [rawOpen, setRawOpen] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [staleWarning, setStaleWarning] = useState(false);
  const [copiedConfig, setCopiedConfig] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setSelectedServerId((prev) =>
      prev && mcpServers.some((s) => s.id === prev)
        ? prev
        : (mcpServers.find((s) => s.status !== "error")?.id ?? mcpServers[0]?.id ?? null),
    );
  }, [mcpServers]);

  const activeToolsList = selectedServerId ? importedJsonByServer[selectedServerId] : undefined;
  const activeExcluded = useMemo(
    () => (selectedServerId ? (excludedByServer[selectedServerId] ?? []) : []),
    [excludedByServer, selectedServerId],
  );

  const runCalculation = useCallback(async () => {
    if (!selectedServerId || activeToolsList === undefined) {
      setCostResult(null);
      return;
    }
    setErrorMsg(null);
    setStaleWarning(false);
    if (isDemoMode) {
      const demo = buildDemoMcpCost(
        snapshot.snapshotId,
        selectedServerId,
        activeToolsList,
        activeExcluded,
      );
      setCostResult(demo);
      setSelectedToolName((prev) =>
        prev && demo.tools.some((t) => t.name === prev) ? prev : (demo.tools[0]?.name ?? null),
      );
      return;
    }

    try {
      const res = await simulateMcpTaxApi({
        snapshotId: snapshot.snapshotId,
        serverItemId: selectedServerId,
        toolsList: activeToolsList,
        excludedToolNames: activeExcluded,
      });
      setCostResult(res);
      setSelectedToolName((prev) =>
        prev && res.tools.some((t) => t.name === prev) ? prev : (res.tools[0]?.name ?? null),
      );
    } catch (err) {
      if (err instanceof StaleSnapshotError) {
        setStaleWarning(true);
      }
      setErrorMsg(err instanceof Error ? err.message : "MCP スキーマ計測に失敗しました。");
    }
  }, [activeExcluded, activeToolsList, isDemoMode, selectedServerId, snapshot.snapshotId]);

  useEffect(() => {
    void runCalculation();
  }, [runCalculation]);

  const handleImportJsonText = (rawText: string) => {
    if (!selectedServerId) {
      setErrorMsg("先に MCP サーバーを選択してください。");
      return;
    }
    try {
      const parsed: unknown = JSON.parse(rawText);
      setImportedJsonByServer((prev) => ({ ...prev, [selectedServerId]: parsed }));
      setExcludedByServer((prev) => ({ ...prev, [selectedServerId]: [] }));
      setPasteOpen(false);
      setPasteText("");
      setErrorMsg(null);
    } catch {
      setErrorMsg("JSON の構文エラーのため読み込めませんでした。");
    }
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 1_000_000) {
      setErrorMsg("ファイルサイズ上限 (1 MB) を超過しています。");
      return;
    }
    const text = await file.text();
    handleImportJsonText(text);
    e.target.value = "";
  };

  const toggleExcludeTool = (name: string) => {
    if (!selectedServerId) return;
    setExcludedByServer((prev) => {
      const cur = new Set(prev[selectedServerId] ?? []);
      if (cur.has(name)) cur.delete(name);
      else cur.add(name);
      return { ...prev, [selectedServerId]: Array.from(cur) };
    });
  };

  const selectedServer = mcpServers.find((s) => s.id === selectedServerId) ?? null;
  const selectedTool = costResult?.tools.find((t) => t.name === selectedToolName) ?? null;

  const rawSelectedSchema = useMemo(() => {
    if (!activeToolsList || !selectedToolName) return "";
    const rec = activeToolsList as {
      tools?: Array<Record<string, unknown>>;
      result?: { tools?: Array<Record<string, unknown>> };
    };
    const arr = Array.isArray(activeToolsList)
      ? (activeToolsList as Array<Record<string, unknown>>)
      : Array.isArray(rec.tools)
        ? rec.tools
        : Array.isArray(rec.result?.tools)
          ? rec.result.tools
          : [];
    const found = arr.find((t) => t.name === selectedToolName);
    return found ? JSON.stringify(found, null, 2) : "";
  }, [activeToolsList, selectedToolName]);

  const maxToolTokens = Math.max(1, ...(costResult?.tools.map((t) => t.totalTokens) ?? [1]));
  const baselineTotalBar = Math.max(1, costResult?.baselineSchemaTokens ?? 1);

  const handleCopyDisabledTools = async () => {
    const payload = JSON.stringify({ disabled_tools: activeExcluded }, null, 2);
    try {
      await navigator.clipboard.writeText(payload);
      setCopiedConfig(true);
      setTimeout(() => setCopiedConfig(false), 1400);
    } catch {
      // Clipboard API unavailable.
    }
  };

  return (
    <div className="workbench-grid">
      {/* Left Pane: MCP Servers & Import */}
      <aside className="left-pane">
        <h2 className="pane-heading">MCP Servers</h2>
        <div className="source-group">
          {mcpServers.length === 0 ? (
            <div className="sim-micro-note">検出された MCP サーバーはありません。</div>
          ) : (
            mcpServers.map((srv) => {
              const hasImported = importedJsonByServer[srv.id] !== undefined;
              const isSse = srv.mcpMeta?.transport === "legacy_sse";
              const isErr = srv.status === "error";
              return (
                <button
                  key={srv.id}
                  type="button"
                  className={`source-row ${selectedServerId === srv.id ? "selected" : ""}`}
                  onClick={() => setSelectedServerId(srv.id)}
                >
                  <span className="source-row-left">
                    <span className="dot-slot">
                      {isErr && <span className="sev-dot critical" />}
                    </span>
                    <span className="source-name">{srv.name}</span>
                  </span>
                  <span className={`micro-tag ${isErr ? "crit" : ""}`}>
                    {isSse
                      ? "非対応 /sse"
                      : hasImported
                        ? "読込済"
                        : srv.mcpMeta?.transport === "stdio"
                          ? "Stdio"
                          : "HTTP"}
                  </span>
                </button>
              );
            })
          )}
        </div>

        <div className="mcp-import-box">
          <div
            className="sim-section-label"
            style={{ display: "flex", alignItems: "center", gap: 6 }}
          >
            <Upload size={12} aria-hidden="true" />
            tools/list JSON インポート
          </div>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            hidden
            onChange={(e) => void handleFileChange(e)}
          />
          <div className="preset-row">
            <button
              type="button"
              className="btn-secondary"
              disabled={!selectedServerId}
              onClick={() => fileInputRef.current?.click()}
            >
              ファイル選択
            </button>
            <button
              type="button"
              className="btn-secondary"
              disabled={!selectedServerId}
              onClick={() => setPasteOpen((v) => !v)}
            >
              JSON 貼付
            </button>
            {selectedServerId && (
              <button
                type="button"
                className="preset-chip"
                onClick={() => handleImportJsonText(JSON.stringify(DEMO_MCP_TOOLS_LIST))}
              >
                サンプル
              </button>
            )}
          </div>
          {pasteOpen && (
            <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 6 }}>
              <textarea
                className="contract-textarea mono"
                rows={5}
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
                placeholder='{ "tools": [ ... ] }'
                spellCheck={false}
              />
              <button
                type="button"
                className="btn-rescan"
                style={{ alignSelf: "flex-end" }}
                onClick={() => handleImportJsonText(pasteText)}
              >
                読み込む
              </button>
            </div>
          )}
          <div className="sim-micro-note">メモリ内処理・保存なし · ライブ接続なし</div>
        </div>
      </aside>

      {/* Center Pane: Footprint Comparison & Ranked Tools */}
      <main className="center-pane">
        {staleWarning && (
          <div className="sim-alert-banner">
            <span>スナップショットが古くなっています。</span>
            <button type="button" className="btn-secondary" onClick={onRescan}>
              Rescan して再計算
            </button>
          </div>
        )}
        {errorMsg && !staleWarning && <div className="sim-alert-banner">{errorMsg}</div>}

        {!costResult ? (
          <div className="panel-card" style={{ color: "var(--on-surface-variant)", fontSize: 13 }}>
            左ペインから MCP サーバーを選択し、<code>tools/list</code> JSON
            をインポートしてください（ライブ接続は行いません）。
          </div>
        ) : (
          <>
            <section className="panel-card">
              <div className="budget-header">
                <div className="budget-title-group">
                  <h2 className="budget-title">Schema Footprint</h2>
                  <span className="pill pill-estimated">推定 (BPE)</span>
                  {costResult.hasNextCursor && (
                    <span className="pill pill-partial">部分: nextCursor</span>
                  )}
                </div>
                <div
                  className="budget-metric tabular"
                  style={{ fontWeight: 700, color: "var(--primary)" }}
                >
                  -{costResult.deltaEagerTokens.toLocaleString()} tok (-{costResult.deltaPercent}%)
                  仮想削減 (Eager 時)
                </div>
              </div>

              <div className="mcp-compare-row">
                <span className="mcp-compare-label mono">Baseline ({costResult.totalTools})</span>
                <div className="mcp-compare-track">
                  <div
                    className="mcp-bar-seg index"
                    style={{
                      width: `${Math.max((costResult.baselineIndexTokens / baselineTotalBar) * 100, 2)}%`,
                    }}
                    title={`Index: ${costResult.baselineIndexTokens} tok`}
                  />
                  <div
                    className="mcp-bar-seg schema"
                    style={{
                      width: `${Math.max(((costResult.baselineSchemaTokens - costResult.baselineIndexTokens) / baselineTotalBar) * 100, 2)}%`,
                    }}
                    title={`Full Schema: ${costResult.baselineSchemaTokens} tok`}
                  />
                </div>
                <span className="mcp-compare-val mono tabular">
                  {costResult.baselineSchemaTokens.toLocaleString()} tok
                </span>
              </div>

              <div className="mcp-compare-row" style={{ marginTop: 8 }}>
                <span className="mcp-compare-label mono">
                  What-if ({costResult.excludedCount} 除外)
                </span>
                <div className="mcp-compare-track">
                  <div
                    className="mcp-bar-seg index"
                    style={{
                      width: `${Math.max((costResult.scenarioIndexTokens / baselineTotalBar) * 100, 1)}%`,
                    }}
                  />
                  <div
                    className="mcp-bar-seg schema-soft"
                    style={{
                      width: `${Math.max((Math.max(0, costResult.scenarioSchemaTokens - costResult.scenarioIndexTokens) / baselineTotalBar) * 100, 0)}%`,
                    }}
                  />
                  {costResult.deltaEagerTokens > 0 && (
                    <div
                      className="mcp-bar-seg removed"
                      style={{
                        width: `${(costResult.deltaEagerTokens / baselineTotalBar) * 100}%`,
                      }}
                      title={`仮想削減: ${costResult.deltaEagerTokens} tok`}
                    />
                  )}
                </div>
                <span className="mcp-compare-val mono tabular">
                  {costResult.scenarioSchemaTokens.toLocaleString()} tok
                </span>
              </div>

              <div className="block-scale" style={{ marginTop: 10 }}>
                <span>
                  ■ Index（Lazy 時常時） · ■ Full Schema（呼出時 / Eager 時） · ▢ 仮想削減
                </span>
                <span className="mono">{costResult.tokenizer}</span>
              </div>
              {costResult.warnings.length > 0 && (
                <div className="sim-micro-note" style={{ color: "var(--partial)", marginTop: 4 }}>
                  {costResult.warnings.join(" / ")}
                </div>
              )}
            </section>

            <section className="diag-table">
              <div className="hook-group-header">
                <span>Tools ({costResult.totalTools})</span>
                <span className="micro-tag">チェック解除で What-if 除外</span>
              </div>
              {costResult.tools.map((tool) => (
                <div
                  key={tool.name}
                  className={`tool-cost-row ${tool.excluded ? "excluded" : ""} ${selectedToolName === tool.name ? "selected" : ""}`}
                >
                  <input
                    type="checkbox"
                    checked={!tool.excluded}
                    aria-label={`${tool.name} を含める`}
                    onChange={() => toggleExcludeTool(tool.name)}
                  />
                  <button
                    type="button"
                    className="tool-cost-btn"
                    onClick={() => setSelectedToolName(tool.name)}
                  >
                    <span className="mono tool-cost-name">{tool.name}</span>
                    <span className="tool-cost-bar-wrap">
                      <span
                        className={`tool-cost-bar-fill ${tool.excluded ? "excluded" : ""}`}
                        style={{
                          width: `${Math.max((tool.totalTokens / maxToolTokens) * 100, 4)}%`,
                        }}
                      />
                    </span>
                    <span className="mono tabular tool-cost-val">
                      {tool.excluded
                        ? `-${tool.totalTokens.toLocaleString()}`
                        : tool.totalTokens.toLocaleString()}{" "}
                      tok
                    </span>
                  </button>
                </div>
              ))}
            </section>
          </>
        )}
      </main>

      {/* Right Pane: Selected Tool Breakdown */}
      <aside className="right-pane">
        <div className="inspector-head">
          <h3 className="inspector-path">
            {selectedServer && selectedTool
              ? `${selectedServer.name} / ${selectedTool.name}`
              : "ツール未選択"}
          </h3>
          {selectedTool && (
            <div className="inspector-pills">
              <span className="pill pill-estimated tabular">
                {selectedTool.totalTokens.toLocaleString()} tok
              </span>
              <span className="pill pill-muted">推定 (BPE)</span>
            </div>
          )}
        </div>

        {selectedTool ? (
          <>
            <div>
              <div className="sim-section-label" style={{ marginBottom: 6 }}>
                Breakdown (description vs inputSchema)
              </div>
              <div className="mcp-compare-track" style={{ height: 24 }}>
                <div
                  className="mcp-bar-seg index"
                  style={{
                    width: `${Math.max(
                      (selectedTool.descriptionTokens /
                        Math.max(1, selectedTool.descriptionTokens + selectedTool.schemaTokens)) *
                        100,
                      8,
                    )}%`,
                  }}
                />
                <div
                  className="mcp-bar-seg schema"
                  style={{
                    width: `${Math.max(
                      (selectedTool.schemaTokens /
                        Math.max(1, selectedTool.descriptionTokens + selectedTool.schemaTokens)) *
                        100,
                      8,
                    )}%`,
                  }}
                />
              </div>
              <div className="block-scale tabular">
                <span>description ({selectedTool.descriptionTokens} tok)</span>
                <span>
                  inputSchema · {selectedTool.paramCount} params ({selectedTool.schemaTokens} tok)
                </span>
              </div>
            </div>

            <div className="lazy-eager-box">
              <div className="lazy-eager-row">
                <strong>Lazy (標準)</strong>
                <span>
                  インデックス {selectedTool.indexTokens} tok のみ常時読込（呼出時のみ{" "}
                  {selectedTool.totalTokens.toLocaleString()} tok 展開）
                </span>
              </div>
              <div className="lazy-eager-row">
                <strong>Eager (force_all_tools_eager)</strong>
                <span>毎ターン {selectedTool.totalTokens.toLocaleString()} tok を全量注入</span>
              </div>
            </div>

            <button
              type="button"
              className="btn-secondary"
              onClick={() => void handleCopyDisabledTools()}
            >
              {copiedConfig ? <Check size={12} /> : <Copy size={12} />}
              disabled_tools 設定例をコピー ({activeExcluded.length})
            </button>

            <div className="diag-table">
              <button
                type="button"
                className="accordion-toggle"
                aria-expanded={rawOpen}
                onClick={() => setRawOpen((o) => !o)}
              >
                {rawOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                <span>Raw Schema Preview (On-Demand)</span>
              </button>
              <pre id="raw-schema-preview" className="raw-pre mono" hidden={!rawOpen}>
                {rawSelectedSchema}
              </pre>
            </div>
          </>
        ) : (
          <div className="sim-micro-note">
            ツールを選択すると description / inputSchema の内訳を表示します。
          </div>
        )}
      </aside>
    </div>
  );
}
