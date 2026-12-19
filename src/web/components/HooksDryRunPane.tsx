import { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronRight, Copy, Check, ShieldAlert, Play } from "lucide-react";
import type {
  AgyHookEvent,
  CliPermissionDecision,
  HarnessSnapshot,
  HookContractResponse,
  HookDryRunResponse,
  HookHandlerDryRun,
} from "../../core/types.js";
import { StaleSnapshotError, simulateHooksApi, validateHookContractApi } from "../api.js";
import {
  DEMO_CONTRACT_INVALID,
  DEMO_CONTRACT_VALID,
  buildDemoContractResult,
  buildDemoHookDryRun,
} from "../demoSnapshot.js";

const LIFECYCLE_EVENTS: readonly AgyHookEvent[] = [
  "SessionStart",
  "PreToolUse",
  "PostToolUse",
  "PreInvocation",
  "PostInvocation",
  "Stop",
];

const TOOL_PRESETS = ["run_command", "edit_file", "read_file", "browser_navigate"] as const;
const ARG_PRESETS = ["npm run test", "git status", "rm -rf dist"] as const;

interface HooksDryRunPaneProps {
  snapshot: HarnessSnapshot;
  isDemoMode: boolean;
  onRescan: () => void;
  onCliDecisionChange: (decision: CliPermissionDecision) => void;
}

function isMatcherEvent(ev: AgyHookEvent): boolean {
  return ev === "PreToolUse" || ev === "PostToolUse";
}

function renderMatcherHighlight(matcher: string, toolName: string | null) {
  if (!matcher) return <span>&quot;&quot; (wildcard)</span>;
  if (matcher === "*") return <span>* (wildcard)</span>;
  if (!toolName) return <span>{matcher}</span>;
  const idx = matcher.indexOf(toolName);
  if (idx === -1) return <span>{matcher}</span>;
  return (
    <span>
      {matcher.slice(0, idx)}
      <mark className="matcher-mark">{matcher.slice(idx, idx + toolName.length)}</mark>
      {matcher.slice(idx + toolName.length)}
    </span>
  );
}

export function HooksDryRunPane({
  snapshot,
  isDemoMode,
  onRescan,
  onCliDecisionChange,
}: HooksDryRunPaneProps) {
  const [event, setEvent] = useState<AgyHookEvent>("PreToolUse");
  const [toolName, setToolName] = useState("run_command");
  const [includeCliPermissions, setIncludeCliPermissions] = useState(false);
  const [targetArg, setTargetArg] = useState("npm run test");

  const [simResult, setSimResult] = useState<HookDryRunResponse | null>(null);
  const [simLoading, setSimLoading] = useState(false);
  const [simError, setSimError] = useState<string | null>(null);
  const [staleWarning, setStaleWarning] = useState(false);

  const [selectedHandlerId, setSelectedHandlerId] = useState<string | null>(null);
  const [skippedOpen, setSkippedOpen] = useState(false);

  const [contractEvent, setContractEvent] = useState<AgyHookEvent>("PreInvocation");
  const [contractPreset, setContractPreset] = useState<"invalid" | "valid">("invalid");
  const [stdoutText, setStdoutText] = useState(DEMO_CONTRACT_INVALID);
  const [contractResult, setContractResult] = useState<HookContractResponse | null>(null);
  const [contractError, setContractError] = useState<string | null>(null);
  const [copiedTemplate, setCopiedTemplate] = useState(false);

  const runDryRun = useCallback(async () => {
    setSimError(null);
    setStaleWarning(false);

    if (isMatcherEvent(event) && toolName.trim().length === 0) {
      setSimError("Tool Name を入力してください。");
      return;
    }

    if (isDemoMode) {
      const demo = buildDemoHookDryRun({
        snapshotId: snapshot.snapshotId,
        event,
        toolName: toolName.trim(),
        targetArg: targetArg.trim(),
        includeCliPermissions,
      });
      setSimResult(demo);
      onCliDecisionChange(demo.cliPermissions.decision);
      setSelectedHandlerId((prev) =>
        demo.handlers.some((h) => h.id === prev)
          ? prev
          : (demo.handlers.find((h) => h.matchState === "matched")?.id ??
            demo.handlers[0]?.id ??
            null),
      );
      return;
    }

    setSimLoading(true);
    try {
      const res = await simulateHooksApi({
        snapshotId: snapshot.snapshotId,
        event,
        toolName: isMatcherEvent(event) ? toolName.trim() : undefined,
        includeCliPermissions,
        targetArg: includeCliPermissions && isMatcherEvent(event) ? targetArg.trim() : undefined,
      });
      setSimResult(res);
      onCliDecisionChange(res.cliPermissions.decision);
      setSelectedHandlerId((prev) =>
        res.handlers.some((h) => h.id === prev)
          ? prev
          : (res.handlers.find((h) => h.matchState === "matched")?.id ??
            res.handlers[0]?.id ??
            null),
      );
    } catch (err) {
      if (err instanceof StaleSnapshotError) {
        setStaleWarning(true);
      }
      setSimError(err instanceof Error ? err.message : "ドライランに失敗しました。");
    } finally {
      setSimLoading(false);
    }
  }, [
    event,
    includeCliPermissions,
    isDemoMode,
    onCliDecisionChange,
    snapshot.snapshotId,
    targetArg,
    toolName,
  ]);

  useEffect(() => {
    void runDryRun();
  }, [runDryRun]);

  const runContractValidation = useCallback(
    async (ev: AgyHookEvent, text: string) => {
      setContractError(null);
      if (isDemoMode) {
        setContractResult(buildDemoContractResult(ev, text));
        return;
      }
      try {
        const res = await validateHookContractApi({ event: ev, stdoutText: text });
        setContractResult(res);
      } catch (err) {
        setContractError(err instanceof Error ? err.message : "契約検証に失敗しました。");
      }
    },
    [isDemoMode],
  );

  useEffect(() => {
    void runContractValidation(contractEvent, stdoutText);
  }, [contractEvent, runContractValidation]);

  const { activeGroups, skippedHandlers } = useMemo(() => {
    const all = simResult?.handlers ?? [];
    const active = all.filter((h) => h.matchState !== "skipped" && h.matchState !== "disabled");
    const skipped = all.filter((h) => h.matchState === "skipped" || h.matchState === "disabled");

    const grouped = new Map<string, HookHandlerDryRun[]>();
    for (const h of active) {
      const list = grouped.get(h.sourceLabel) ?? [];
      list.push(h);
      grouped.set(h.sourceLabel, list);
    }
    return { activeGroups: Array.from(grouped.entries()), skippedHandlers: skipped };
  }, [simResult]);

  const selectedHandler = useMemo(
    () => simResult?.handlers.find((h) => h.id === selectedHandlerId) ?? null,
    [selectedHandlerId, simResult],
  );

  const matchedForBar = useMemo(
    () => (simResult?.handlers ?? []).filter((h) => h.matchState === "matched"),
    [simResult],
  );

  const handleCopyTemplate = async () => {
    const text = contractResult?.fixTemplate ?? DEMO_CONTRACT_VALID[contractEvent];
    try {
      await navigator.clipboard.writeText(text);
      setCopiedTemplate(true);
      setTimeout(() => setCopiedTemplate(false), 1400);
    } catch {
      // Clipboard API unavailable.
    }
  };

  return (
    <div className="workbench-grid">
      {/* Left Pane: Scenario Selector */}
      <aside className="left-pane">
        <h2 className="pane-heading">Scenario</h2>

        <div className="source-group">
          <div className="sim-section-label">Lifecycle Events</div>
          {LIFECYCLE_EVENTS.map((ev) => (
            <button
              key={ev}
              type="button"
              className={`source-row ${event === ev ? "selected" : ""}`}
              onClick={() => setEvent(ev)}
            >
              <span className="source-name">{ev}</span>
              {event === ev && simResult && simResult.matchedCount > 0 && (
                <span className="pill pill-estimated tabular">{simResult.matchedCount}</span>
              )}
            </button>
          ))}
        </div>

        {isMatcherEvent(event) && (
          <div className="source-group">
            <label className="sim-section-label" htmlFor="sim-tool-name">
              Tool Name (matcher 対象)
            </label>
            <input
              id="sim-tool-name"
              type="text"
              className="sim-input mono"
              value={toolName}
              onChange={(e) => setToolName(e.target.value)}
              placeholder="run_command"
            />
            <div className="preset-row">
              {TOOL_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  className={`preset-chip mono ${toolName === preset ? "active" : ""}`}
                  onClick={() => setToolName(preset)}
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="sim-optin-box">
          <button
            type="button"
            className="toggle-switch"
            role="switch"
            aria-checked={includeCliPermissions}
            onClick={() => setIncludeCliPermissions((v) => !v)}
            style={{ border: "none", background: "transparent", padding: 0, width: "100%" }}
          >
            <span className={`toggle-track ${includeCliPermissions ? "on" : ""}`}>
              <span className="toggle-thumb" />
            </span>
            <span style={{ fontWeight: 600, fontSize: 12 }}>CLI settings.json を読み込む</span>
          </button>
          <div className="sim-micro-note mono">~/.gemini/antigravity-cli/settings.json</div>

          {includeCliPermissions && isMatcherEvent(event) && (
            <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 4 }}>
              <label className="sim-section-label" htmlFor="sim-target-arg">
                Target Argument (任意)
              </label>
              <input
                id="sim-target-arg"
                type="text"
                className="sim-input mono"
                value={targetArg}
                onChange={(e) => setTargetArg(e.target.value)}
                placeholder="npm run test"
              />
              <div className="preset-row">
                {ARG_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    className={`preset-chip mono ${targetArg === preset ? "active" : ""}`}
                    onClick={() => setTargetArg(preset)}
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {simResult && (
          <div className="sim-counters tabular">
            <span>
              Matched <strong>{simResult.matchedCount}</strong>
            </span>
            <span>
              Skipped <strong>{simResult.skippedCount}</strong>
            </span>
            <span>
              Invalid{" "}
              <strong style={{ color: simResult.invalidCount > 0 ? "var(--critical)" : undefined }}>
                {simResult.invalidCount}
              </strong>
            </span>
          </div>
        )}
      </aside>

      {/* Center Pane: Source-Grouped Dry-Run Results */}
      <main className="center-pane">
        {staleWarning && (
          <div className="sim-alert-banner">
            <span>スナップショットが古くなっています。</span>
            <button type="button" className="btn-secondary" onClick={onRescan}>
              Rescan して再実行
            </button>
          </div>
        )}
        {simError && !staleWarning && <div className="sim-alert-banner">{simError}</div>}

        <section className="panel-card">
          <div className="budget-header">
            <div className="budget-title-group">
              <h2 className="budget-title">直列上限・仮定</h2>
              <span className="pill pill-muted">静的判定</span>
            </div>
            <div className="budget-metric tabular">
              {simLoading
                ? "計算中..."
                : simResult
                  ? `${matchedForBar.map((h) => `${h.timeoutSeconds ?? 30}s`).join(" + ") || "0s"} = ${simResult.serialTimeoutSeconds}s`
                  : "—"}
            </div>
          </div>

          <div className="timeout-bar-track">
            {matchedForBar.length === 0 ? (
              <div className="timeout-bar-empty">一致する有効ハンドラなし</div>
            ) : (
              matchedForBar.map((h, i) => {
                const secs = h.timeoutSeconds ?? 30;
                const pct =
                  simResult && simResult.serialTimeoutSeconds > 0
                    ? (secs / simResult.serialTimeoutSeconds) * 100
                    : 0;
                return (
                  <button
                    key={h.id}
                    type="button"
                    className={`timeout-seg ${i % 2 === 0 ? "ws" : "global"} ${h.id === selectedHandlerId ? "selected" : ""}`}
                    style={{ width: `${Math.max(pct, 8)}%` }}
                    title={`${h.hookName} (${secs}s${h.isDefaultTimeout ? " default" : ""})`}
                    onClick={() => setSelectedHandlerId(h.id)}
                  >
                    {secs}s
                  </button>
                );
              })
            )}
          </div>
          <div className="block-scale">
            <span>表示順・実行順は未保証</span>
            <span>実測レイテンシではありません</span>
          </div>
        </section>

        {includeCliPermissions && simResult && (
          <section className="panel-card perm-card">
            <div className="budget-header" style={{ marginBottom: 8 }}>
              <div className="budget-title-group">
                <ShieldAlert size={14} aria-hidden="true" />
                <h2 className="budget-title">CLI Permissions (Deny &gt; Ask &gt; Allow)</h2>
                <span className="pill pill-muted">静的判定</span>
              </div>
              <span
                className={`pill ${
                  simResult.cliPermissions.decision === "deny"
                    ? "pill-critical"
                    : simResult.cliPermissions.decision === "ask"
                      ? "pill-warning"
                      : simResult.cliPermissions.decision === "allow"
                        ? "pill-verified"
                        : "pill-muted"
                }`}
              >
                {simResult.cliPermissions.decision.toUpperCase()}
              </span>
            </div>
            <div className="perm-meta tabular">
              <span>deny {simResult.cliPermissions.counts.deny}</span>
              <span>ask {simResult.cliPermissions.counts.ask}</span>
              <span>allow {simResult.cliPermissions.counts.allow}</span>
              {simResult.cliPermissions.mappedAction && (
                <span className="mono">action: {simResult.cliPermissions.mappedAction}</span>
              )}
            </div>
            {simResult.cliPermissions.matchedRules.length > 0 && (
              <div className="perm-rule-list">
                {simResult.cliPermissions.matchedRules.map((rule, idx) => (
                  <div key={`${rule.list}:${rule.raw}:${idx}`} className="perm-rule-row">
                    <span
                      className={`pill ${
                        rule.list === "deny"
                          ? "pill-critical"
                          : rule.list === "ask"
                            ? "pill-warning"
                            : "pill-verified"
                      }`}
                    >
                      {rule.list.toUpperCase()}
                    </span>
                    <span className="mono" style={{ fontSize: 12 }}>
                      {rule.raw}
                    </span>
                    <span className="micro-tag">
                      {rule.error ? `error: ${rule.error}` : rule.mode}
                    </span>
                  </div>
                ))}
              </div>
            )}
            <div className="sim-micro-note" style={{ marginTop: 6 }}>
              {simResult.cliPermissions.note}
            </div>
          </section>
        )}

        <section className="hook-groups-wrap">
          {activeGroups.length === 0 ? (
            <div
              className="panel-card"
              style={{ color: "var(--on-surface-variant)", fontSize: 12 }}
            >
              一致するハンドラまたは検出エラーはありません。
            </div>
          ) : (
            activeGroups.map(([sourceLabel, list]) => (
              <div key={sourceLabel} className="diag-table">
                <div className="hook-group-header">
                  <span className="mono">{sourceLabel}</span>
                  <span className="micro-tag tabular">{list.length}</span>
                </div>
                {list.map((h) => {
                  const isCrit =
                    h.matchState === "misplaced" ||
                    h.matchState === "malformed" ||
                    h.matchState === "invalid_regex" ||
                    h.matchState === "unsupported_regex";
                  return (
                    <button
                      key={h.id}
                      type="button"
                      className={`hook-row ${h.id === selectedHandlerId ? "selected" : ""}`}
                      onClick={() => setSelectedHandlerId(h.id)}
                    >
                      <span className="dot-slot">
                        {isCrit && <span className="sev-dot critical" />}
                      </span>
                      <span className="mono hook-row-name">{h.hookName}</span>
                      <span className="mono hook-row-matcher">
                        {isCrit ? h.reasonText : h.matcher !== null ? h.matcher || '""' : h.event}
                      </span>
                      <span className="hook-row-right tabular">
                        {isCrit ? (
                          <span className="pill pill-critical">実測</span>
                        ) : (
                          <>
                            <span className="micro-tag">
                              {h.timeoutSeconds ?? 30}s{h.isDefaultTimeout ? " (default)" : ""}
                            </span>
                            <span className="pill pill-muted">fail-open</span>
                          </>
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            ))
          )}

          {skippedHandlers.length > 0 && (
            <div className="diag-table">
              <button
                type="button"
                className="accordion-toggle"
                aria-expanded={skippedOpen}
                onClick={() => setSkippedOpen((o) => !o)}
              >
                {skippedOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                <span>Skipped / Disabled ({skippedHandlers.length}件を表示)</span>
              </button>
              {skippedOpen &&
                skippedHandlers.map((h) => (
                  <button
                    key={h.id}
                    type="button"
                    className={`hook-row muted ${h.id === selectedHandlerId ? "selected" : ""}`}
                    onClick={() => setSelectedHandlerId(h.id)}
                  >
                    <span className="dot-slot" />
                    <span className="mono hook-row-name">{h.hookName}</span>
                    <span className="mono hook-row-matcher">{h.reasonText}</span>
                    <span className="micro-tag">{h.matchState}</span>
                  </button>
                ))}
            </div>
          )}
        </section>
      </main>

      {/* Right Pane: Handler Evidence + Hook Output Contract Validator */}
      <aside className="right-pane">
        <section className="inspector-section">
          <div className="inspector-head">
            <h3 className="inspector-path">
              {selectedHandler
                ? `${selectedHandler.hookName} · ${selectedHandler.sourcePath}`
                : "ハンドラ未選択"}
            </h3>
            {selectedHandler && (
              <div className="inspector-pills">
                <span className="pill pill-muted">静的判定</span>
                <span
                  className={`pill ${
                    selectedHandler.matchState === "matched"
                      ? "pill-estimated"
                      : selectedHandler.matchState === "skipped" ||
                          selectedHandler.matchState === "disabled"
                        ? "pill-muted"
                        : "pill-critical"
                  }`}
                >
                  {selectedHandler.matchState}
                </span>
                <span className="pill pill-muted">fail-open</span>
              </div>
            )}
          </div>

          {selectedHandler && (
            <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 10 }}>
              {selectedHandler.matcher !== null && (
                <div className="matcher-preview mono">
                  {renderMatcherHighlight(selectedHandler.matcher, simResult?.toolName ?? null)}
                  <span className="pill pill-muted" style={{ marginLeft: 8 }}>
                    完全一致プロファイル
                  </span>
                </div>
              )}
              {selectedHandler.ambiguousPartialMatch && (
                <div className="sim-micro-note" style={{ color: "var(--warning)" }}>
                  部分一致のみヒットします。CLI バージョンによって挙動が異なる可能性があります。
                </div>
              )}
              <div className="sim-evidence-text">
                Timeout: {selectedHandler.timeoutSeconds ?? "—"}s · Error policy:
                fail-open（ユーザー/WS フック; 組織必須 PreToolUse のみ fail-closed）
              </div>
              <div className="sim-micro-note">
                実行時 stdout / decision は未実行のため不明（実行時のみ）
              </div>
            </div>
          )}
        </section>

        <section className="inspector-section contract-section">
          <div className="budget-header" style={{ marginBottom: 8 }}>
            <h3 className="budget-title" style={{ fontSize: 13 }}>
              Hook Output Contract
            </h3>
            <select
              className="cwd-select"
              aria-label="Contract event"
              value={contractEvent}
              onChange={(e) => {
                const next = e.target.value as AgyHookEvent;
                setContractEvent(next);
                if (contractPreset === "valid") {
                  setStdoutText(DEMO_CONTRACT_VALID[next]);
                }
              }}
            >
              {LIFECYCLE_EVENTS.map((ev) => (
                <option key={ev} value={ev}>
                  {ev}
                </option>
              ))}
            </select>
          </div>

          <div className="preset-row" style={{ marginBottom: 8 }}>
            <button
              type="button"
              className={`preset-chip ${contractPreset === "invalid" ? "active" : ""}`}
              onClick={() => {
                setContractPreset("invalid");
                setStdoutText(DEMO_CONTRACT_INVALID);
                void runContractValidation(contractEvent, DEMO_CONTRACT_INVALID);
              }}
            >
              不正サンプル
            </button>
            <button
              type="button"
              className={`preset-chip ${contractPreset === "valid" ? "active" : ""}`}
              onClick={() => {
                setContractPreset("valid");
                const v = DEMO_CONTRACT_VALID[contractEvent];
                setStdoutText(v);
                void runContractValidation(contractEvent, v);
              }}
            >
              有効サンプル
            </button>
            <button
              type="button"
              className="btn-secondary"
              style={{ marginLeft: "auto" }}
              onClick={() => void runContractValidation(contractEvent, stdoutText)}
            >
              <Play size={11} aria-hidden="true" />
              検証
            </button>
          </div>

          <textarea
            className="contract-textarea mono"
            rows={6}
            aria-label="Hook stdout JSON"
            value={stdoutText}
            onChange={(e) => setStdoutText(e.target.value)}
            spellCheck={false}
          />

          {contractError && <div className="sim-alert-banner">{contractError}</div>}

          {contractResult && (
            <div className="diag-table" style={{ marginTop: 8 }}>
              <div className="contract-summary-row">
                <span
                  className={`pill ${contractResult.valid ? "pill-verified" : "pill-critical"}`}
                >
                  {contractResult.valid ? "Protojson OK" : "Protojson 違反"}
                </span>
                <span className="sim-micro-note">{contractResult.runtimeEffect}</span>
              </div>
              {contractResult.issues.map((issue, idx) => (
                <div key={`${issue.pointer}:${idx}`} className="contract-issue-row">
                  <span
                    className={`sev-dot ${issue.severity === "error" ? "critical" : "warning"}`}
                    style={{ marginTop: 5, flexShrink: 0 }}
                  />
                  <div style={{ minWidth: 0 }}>
                    <div className="mono" style={{ fontSize: 12, fontWeight: 600 }}>
                      {issue.pointer}
                    </div>
                    <div className="sim-micro-note">{issue.message}</div>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="contract-footer">
            <span className="sim-micro-note">メモリ内検証のみ・ログ/保存なし</span>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => void handleCopyTemplate()}
            >
              {copiedTemplate ? <Check size={12} /> : <Copy size={12} />}
              修正テンプレートをコピー
            </button>
          </div>
        </section>
      </aside>
    </div>
  );
}
