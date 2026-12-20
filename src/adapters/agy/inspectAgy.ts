import crypto from "node:crypto";
import path from "node:path";
import type {
  HarnessAdapter,
  InspectInput,
  InspectResult,
  ParsedHookHandlerRecord,
} from "../../core/adapter.js";
import { stableId } from "../../core/adapter.js";
import type { BoundedReader } from "../../core/boundedReader.js";
import { TOKEN_ESTIMATOR_ID, estimateTokens, truncateAtLineBoundary } from "../../core/tokens.js";
import type {
  BudgetSegment,
  DiagnosticFinding,
  HarnessItem,
  HarnessManifest,
  HarnessManifestItem,
  ItemCategory,
  PrecedenceSlot,
  PrecedenceStep,
  ScopeLayer,
} from "../../core/types.js";
import {
  AGY_ADAPTER_ID,
  AGY_BUDGET_WARN_RATIO,
  AGY_CUSTOMIZATION_DIRS,
  AGY_RULES_BUDGET_TOKENS,
  AGY_RULE_FILENAMES,
  AGY_RULE_FILE_CAP_BYTES,
  AGY_SKILL_TRIM_BYTES,
} from "./constants.js";
import { parseFrontmatter } from "./frontmatter.js";
import { expandRuleIncludes } from "./includes.js";
import { resolveJsonManifest, shouldIncludeDirectoryEntry } from "./manifests.js";
import { validateHooksJson, validateMcpConfig, validateSkillMd } from "./validators.js";

function isRecord(val: unknown): val is Record<string, unknown> {
  return val !== null && typeof val === "object" && !Array.isArray(val);
}

function buildPrecedenceLane(
  activeSlot: PrecedenceSlot,
  state: "active" | "shadowed" | "blocked" | "disabled" | "absent",
  shadowedBy?: PrecedenceSlot,
): PrecedenceStep[] {
  const slots: PrecedenceSlot[] = ["workspace", "declared_workspace", "global", "builtin"];
  return slots.map((layer) => {
    if (layer === activeSlot) {
      return { layer, state };
    }
    if (shadowedBy && layer === shadowedBy) {
      return { layer, state: "active", note: "優先採用" };
    }
    return { layer, state: "absent" };
  });
}

function toPrecedenceSlot(scope: ScopeLayer): PrecedenceSlot {
  switch (scope) {
    case "workspace":
    case "coexisting":
      return "workspace";
    case "declared_workspace":
      return "declared_workspace";
    case "global":
    case "declared_global":
      return "global";
    case "builtin":
      return "builtin";
  }
}

function getAncestorDirs(targetDir: string, repoRoot: string): string[] {
  const dirs: string[] = [];
  let current = path.normalize(targetDir);
  const normRoot = path.normalize(repoRoot);
  while (true) {
    dirs.push(current);
    if (current === normRoot) break;
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return dirs;
}

function shortDisplayName(displayPath: string): string {
  const parts = displayPath.split("/");
  if (parts.length <= 2) return displayPath;
  if (displayPath.startsWith("~/.gemini/config/")) {
    return `global/${parts.slice(-2).join("/")}`;
  }
  return parts.slice(-2).join("/");
}

async function readPluginEnabledOverrides(
  globalRoot: string,
  reader: BoundedReader,
): Promise<Map<string, boolean>> {
  const map = new Map<string, boolean>();
  const read = await reader.readFileConfined(path.join(globalRoot, "config.json"), globalRoot, [
    globalRoot,
  ]);
  if (!read.ok) return map;
  try {
    const parsed: unknown = JSON.parse(read.content);
    if (!isRecord(parsed) || !isRecord(parsed.plugins)) return map;
    for (const [dirName, cfg] of Object.entries(parsed.plugins)) {
      if (isRecord(cfg) && typeof cfg.enabled === "boolean") {
        map.set(dirName, cfg.enabled);
      }
    }
  } catch {
    return map;
  }
  return map;
}

export const agyAdapter: HarnessAdapter = {
  id: AGY_ADAPTER_ID,

  async inspect(input: InspectInput, reader: BoundedReader): Promise<InspectResult> {
    const realRepoRoot = await reader.canonicalizeRoot(input.repoRoot);
    if (!realRepoRoot) {
      throw new Error(`リポジトリルートを開けません: ${input.repoRoot}`);
    }

    const rawTarget = path.isAbsolute(input.targetCwd)
      ? input.targetCwd
      : path.resolve(realRepoRoot, input.targetCwd);
    const resolvedTarget = await reader.resolveConfined(rawTarget, realRepoRoot, [
      realRepoRoot,
      input.repoRoot,
    ]);
    if (!resolvedTarget.ok) {
      throw new Error(`対象 CWD がリポジトリ外または無効です: ${input.targetCwd}`);
    }

    const realGlobalRoot =
      input.globalRoot !== null ? await reader.canonicalizeRoot(input.globalRoot) : null;
    const globalAvailable = realGlobalRoot !== null;
    const effectiveIncludeGlobal = input.includeGlobal && realGlobalRoot !== null;

    const items: HarnessItem[] = [];
    const diagnostics: DiagnosticFinding[] = [];
    const contentById = new Map<string, string>();
    const hookHandlers: ParsedHookHandlerRecord[] = [];
    const seenRulePaths = new Set<string>();
    const seenSkillNames = new Map<string, { itemId: string; scope: ScopeLayer }>();
    const seenPluginDirs = new Map<string, { itemId: string; scope: ScopeLayer }>();
    const coverageNotes: string[] = [];
    let blockedCount = 0;

    const pluginOverrides =
      effectiveIncludeGlobal && realGlobalRoot
        ? await readPluginEnabledOverrides(realGlobalRoot, reader)
        : new Map<string, boolean>();

    const addDiagnostic = (d: Omit<DiagnosticFinding, "id">): string => {
      const id = stableId("diag", `${d.code}:${d.targetPath}:${d.title}`);
      if (!diagnostics.some((existing) => existing.id === id)) {
        diagnostics.push({ ...d, id });
      }
      if (d.itemId) {
        const targetItem = items.find((it) => it.id === d.itemId);
        if (targetItem && !targetItem.diagnosticIds.includes(id)) {
          targetItem.diagnosticIds.push(id);
        }
      }
      return id;
    };

    const addRuleFile = async (params: {
      filePath: string;
      baseDir: string;
      allowedRoots: readonly string[];
      scope: ScopeLayer;
      standalone: boolean;
      reasonPrefix: string;
    }): Promise<void> => {
      const { filePath, baseDir, allowedRoots, scope, standalone, reasonPrefix } = params;
      const read = await reader.readFileConfined(filePath, baseDir, allowedRoots);
      if (!read.ok) {
        if (read.reason === "blocked_outside_root" || read.reason === "symlink_escape") {
          blockedCount += 1;
          coverageNotes.push(`ルール参照をブロック: ${filePath}`);
          const displayPath = reader.toDisplayPath(filePath, realRepoRoot);
          const id = stableId("item", `rule:${scope}:${displayPath}`);
          items.push({
            id,
            category: "rule",
            name: path.basename(filePath),
            shortPath: path.basename(filePath),
            displayPath,
            scope,
            status: "blocked",
            disclosure: "always_on",
            bytes: null,
            expandedBytes: null,
            capBytes: AGY_RULE_FILE_CAP_BYTES,
            truncated: false,
            truncatedBytes: 0,
            estimatedTokens: null,
            budgetDisposition: "not_applicable",
            precedenceLane: buildPrecedenceLane(toPrecedenceSlot(scope), "blocked"),
            resolutionReason: read.detail,
            includeSegments: [],
            hasRawContent: false,
            diagnosticIds: [],
          });
          addDiagnostic({
            severity: "warning",
            precision: "verified",
            code: "RULE_BLOCKED",
            title: "外部ルール参照ブロック",
            summary: read.detail,
            targetPath: displayPath,
            itemId: id,
            fixGuide:
              "許可ルート外への参照です。リポジトリ内に配置するか CLI 権限を確認してください。",
          });
        }
        return;
      }

      if (seenRulePaths.has(read.realPath)) return;
      seenRulePaths.add(read.realPath);

      const displayPath = reader.toDisplayPath(read.realPath, realRepoRoot);
      const fm = parseFrontmatter(read.content);
      const isModelDecision = !standalone && fm.fields.trigger === "model_decision";
      const disclosure = isModelDecision ? "model_decision" : "always_on";

      const expanded = await expandRuleIncludes({
        rootFileRealPath: read.realPath,
        rootContent: read.content,
        rootDisplayPath: displayPath,
        allowedRoots,
        repoRoot: realRepoRoot,
        reader,
      });

      if (expanded.blockedCount > 0) {
        blockedCount += expanded.blockedCount;
        coverageNotes.push(
          `${displayPath} 内の外部 @include ${expanded.blockedCount} 件をブロック`,
        );
      }

      const trunc = truncateAtLineBoundary(expanded.expandedText, AGY_RULE_FILE_CAP_BYTES);
      const estTokens = estimateTokens(trunc.retainedText);
      const id = stableId("item", `rule:${scope}:${displayPath}`);
      contentById.set(id, read.content);

      const item: HarnessItem = {
        id,
        category: "rule",
        name: path.basename(read.realPath),
        shortPath: shortDisplayName(displayPath),
        displayPath,
        scope,
        status: "loaded",
        disclosure,
        bytes: read.bytes,
        expandedBytes: expanded.expandedBytes,
        capBytes: AGY_RULE_FILE_CAP_BYTES,
        truncated: trunc.truncated,
        truncatedBytes: trunc.truncatedBytes,
        estimatedTokens: estTokens,
        budgetDisposition: disclosure === "always_on" ? "inline" : "exempt",
        precedenceLane: buildPrecedenceLane(toPrecedenceSlot(scope), "active"),
        resolutionReason: trunc.truncated
          ? `${reasonPrefix} @[label](path) 展開後 ${expanded.expandedBytes.toLocaleString()} B で上限 24,000 B を超過し、末尾 ${trunc.truncatedBytes.toLocaleString()} B が切り詰められます。`
          : `${reasonPrefix} ${disclosure === "always_on" ? "常時適用" : "model_decision（条件時のみ展開）"}。`,
        includeSegments: expanded.segments,
        hasRawContent: true,
        diagnosticIds: [],
      };
      items.push(item);

      if (trunc.truncated) {
        addDiagnostic({
          severity: "critical",
          precision: "verified",
          code: "RULE_CAP_EXCEEDED",
          title: "24 KB 上限超過（切り詰め）",
          summary: `@[label](path) 展開後に 24,000 B 上限を超過し、末尾 ${trunc.truncatedBytes.toLocaleString()} B が行境界で切り詰められます。`,
          targetPath: displayPath,
          itemId: id,
          metricLabel: `${expanded.expandedBytes.toLocaleString()} / 24,000 B`,
          fixGuide:
            "長大な @include 参照先を分割するか、不要な詳細を references/ や model_decision ルールへ分離してください。",
        });
      }

      if (expanded.hasCycle) {
        addDiagnostic({
          severity: "critical",
          precision: "verified",
          code: "RULE_INCLUDE_CYCLE",
          title: "@include 循環参照",
          summary: `${displayPath} の @[label](path) 展開に循環参照があります。`,
          targetPath: displayPath,
          itemId: id,
          fixGuide: "相互参照している @include を見直し、一方向の参照構造に整理してください。",
        });
      }

      if (expanded.blockedCount > 0) {
        addDiagnostic({
          severity: "warning",
          precision: "verified",
          code: "RULE_INCLUDE_BLOCKED",
          title: "@include 外部パスブロック",
          summary: `${displayPath} 内の ${expanded.blockedCount} 件の外部参照は許可ルート外のため読み取られていません。`,
          targetPath: displayPath,
          itemId: id,
          metricLabel: `${expanded.blockedCount} blocked`,
          fixGuide: "参照先ファイルをリポジトリ内に移すか、インライン化を検討してください。",
        });
      }

      if (expanded.missingCount > 0) {
        addDiagnostic({
          severity: "warning",
          precision: "verified",
          code: "RULE_INCLUDE_MISSING",
          title: "@include 参照切れ",
          summary: `${displayPath} 内に存在しない参照先が ${expanded.missingCount} 件あります。`,
          targetPath: displayPath,
          itemId: id,
          metricLabel: `${expanded.missingCount} missing`,
          fixGuide: "リンク切れの相対パスを実在ファイルへ修正するか記述を削除してください。",
        });
      }

      if (standalone && fm.hasFrontmatter) {
        addDiagnostic({
          severity: "warning",
          precision: "verified",
          code: "STANDALONE_FRONTMATTER",
          title: "YAML frontmatter ノイズ",
          summary: `単体 ${path.basename(read.realPath)} では YAML frontmatter が条件分岐に使われません。`,
          targetPath: `${displayPath}:1`,
          itemId: id,
          fixGuide:
            "単体 AGENTS.md / GEMINI.md の先頭 YAML frontmatter を削除するか、条件付きルールは .agents/rules/ へ移してください。",
        });
      }
    };

    const addSkillDir = async (params: {
      skillDir: string;
      allowedRoots: readonly string[];
      scope: ScopeLayer;
    }): Promise<void> => {
      const { skillDir, allowedRoots, scope } = params;
      const skillFile = path.join(skillDir, "SKILL.md");
      const read = await reader.readFileConfined(skillFile, skillDir, allowedRoots);
      if (!read.ok) return;

      const displayPath = reader.toDisplayPath(read.realPath, realRepoRoot);
      const dirName = path.basename(skillDir);
      const validation = validateSkillMd(dirName, read.content, AGY_SKILL_TRIM_BYTES);
      const existing = seenSkillNames.get(validation.name);
      const id = stableId("item", `skill:${scope}:${displayPath}`);
      contentById.set(id, read.content);

      const isShadowed = existing !== undefined;
      if (!existing) {
        seenSkillNames.set(validation.name, { itemId: id, scope });
      }

      items.push({
        id,
        category: "skill",
        name: validation.name,
        shortPath: shortDisplayName(displayPath),
        displayPath,
        scope,
        status: isShadowed ? "shadowed" : "loaded",
        disclosure: "metadata_only",
        bytes: read.bytes,
        expandedBytes: read.bytes,
        capBytes: null,
        truncated: false,
        truncatedBytes: 0,
        estimatedTokens: estimateTokens(validation.metadataTokensText),
        budgetDisposition: "exempt",
        precedenceLane: buildPrecedenceLane(
          toPrecedenceSlot(scope),
          isShadowed ? "shadowed" : "active",
          isShadowed ? toPrecedenceSlot(existing.scope) : undefined,
        ),
        resolutionReason: isShadowed
          ? `同名スキル "${validation.name}" が上位スコープ (${existing.scope}) に存在するため上書きされています。`
          : "Skills は起動時に name + description のみ注入され、本文は発動時に読み込まれます。",
        includeSegments: [],
        hasRawContent: true,
        diagnosticIds: [],
      });

      if (!isShadowed) {
        for (const issue of validation.issues) {
          addDiagnostic({
            severity: issue.severity,
            precision: "verified",
            code: issue.code,
            title: issue.title,
            summary: issue.summary,
            targetPath: displayPath,
            itemId: id,
            metricLabel: issue.metricLabel,
            fixGuide: issue.fixGuide,
          });
        }
      }
    };

    const addHooksFile = async (params: {
      hooksFile: string;
      allowedRoots: readonly string[];
      scope: ScopeLayer;
    }): Promise<void> => {
      const { hooksFile, allowedRoots, scope } = params;
      const read = await reader.readFileConfined(hooksFile, path.dirname(hooksFile), allowedRoots);
      if (!read.ok) return;

      const displayPath = reader.toDisplayPath(read.realPath, realRepoRoot);
      const validation = validateHooksJson(read.content);
      const hasCritical = validation.issues.some((i) => i.severity === "critical");
      const id = stableId("item", `hook:${scope}:${displayPath}`);
      contentById.set(id, read.content);

      items.push({
        id,
        category: "hook",
        name: shortDisplayName(displayPath),
        shortPath: shortDisplayName(displayPath),
        displayPath,
        scope,
        status: hasCritical ? "error" : validation.meta.enabled ? "loaded" : "disabled",
        disclosure: "lifecycle",
        bytes: read.bytes,
        expandedBytes: read.bytes,
        capBytes: null,
        truncated: false,
        truncatedBytes: 0,
        estimatedTokens: null,
        budgetDisposition: "not_applicable",
        precedenceLane: buildPrecedenceLane(
          toPrecedenceSlot(scope),
          validation.meta.enabled ? "active" : "disabled",
        ),
        resolutionReason: `イベント: ${validation.meta.events.join(", ") || "なし"}（ハンドラ ${validation.meta.handlerCount} 件）。`,
        includeSegments: [],
        hookMeta: validation.meta,
        hasRawContent: true,
        diagnosticIds: [],
      });

      const sourceLabel =
        scope === "global" || scope === "declared_global"
          ? `Global (${displayPath})`
          : displayPath.includes("/plugins/")
            ? `Plugin (${displayPath})`
            : `Workspace (${displayPath})`;

      for (const h of validation.handlers) {
        hookHandlers.push({
          id: stableId("hookh", `${id}:${h.hookName}:${h.event}:${h.groupIndex}:${h.handlerIndex}`),
          sourceItemId: id,
          sourcePath: displayPath,
          sourceLabel,
          scope,
          ...h,
        });
      }

      for (const issue of validation.issues) {
        addDiagnostic({
          severity: issue.severity,
          precision: "verified",
          code: issue.code,
          title: issue.title,
          summary: issue.summary,
          targetPath: displayPath,
          itemId: id,
          metricLabel: issue.metricLabel,
          fixGuide: issue.fixGuide,
        });
      }
    };

    const addMcpConfigFile = async (params: {
      mcpFile: string;
      allowedRoots: readonly string[];
      scope: ScopeLayer;
    }): Promise<void> => {
      const { mcpFile, allowedRoots, scope } = params;
      const read = await reader.readFileConfined(mcpFile, path.dirname(mcpFile), allowedRoots);
      if (!read.ok) return;

      const displayPath = reader.toDisplayPath(read.realPath, realRepoRoot);
      const validation = validateMcpConfig(read.content);

      for (const issue of validation.fileIssues) {
        addDiagnostic({
          severity: issue.severity,
          precision: "verified",
          code: issue.code,
          title: issue.title,
          summary: issue.summary,
          targetPath: displayPath,
          itemId: null,
          fixGuide: issue.fixGuide,
        });
      }

      for (const server of validation.servers) {
        const hasCritical = server.issues.some((i) => i.severity === "critical");
        const id = stableId("item", `mcp:${scope}:${displayPath}:${server.name}`);
        contentById.set(id, JSON.stringify(server.sanitizedPreview, null, 2));

        items.push({
          id,
          category: "mcp",
          name: server.name,
          shortPath: server.name,
          displayPath: `${displayPath}#${server.name}`,
          scope,
          status: hasCritical ? "error" : "loaded",
          disclosure: "transport",
          bytes: null,
          expandedBytes: null,
          capBytes: null,
          truncated: false,
          truncatedBytes: 0,
          estimatedTokens: null,
          budgetDisposition: "exempt",
          precedenceLane: buildPrecedenceLane(toPrecedenceSlot(scope), "active"),
          resolutionReason:
            server.meta.transport === "legacy_sse"
              ? "旧 HTTP+SSE (/sse) は Antigravity 非対応です。"
              : `Transport: ${server.meta.transport}${server.meta.endpointHost ? ` (${server.meta.endpointHost})` : ""}。env 値は非表示（キー名のみ表示）。`,
          includeSegments: [],
          mcpMeta: server.meta,
          hasRawContent: true,
          diagnosticIds: [],
        });

        for (const issue of server.issues) {
          addDiagnostic({
            severity: issue.severity,
            precision: "verified",
            code: issue.code,
            title: issue.title,
            summary: issue.summary,
            targetPath: `${displayPath}#${server.name}`,
            itemId: id,
            fixGuide: issue.fixGuide,
          });
        }
      }
    };

    const addPluginDir = async (params: {
      pluginDir: string;
      allowedRoots: readonly string[];
      scope: ScopeLayer;
    }): Promise<void> => {
      const { pluginDir, allowedRoots, scope } = params;
      const manifestRead = await reader.readFileConfined(
        path.join(pluginDir, "plugin.json"),
        pluginDir,
        allowedRoots,
      );
      if (!manifestRead.ok) return;

      const dirName = path.basename(pluginDir);
      const displayPath = reader.toDisplayPath(manifestRead.realPath, realRepoRoot);
      let pluginName = dirName;
      let declaredDisabled = false;
      let invalidPluginJson = false;
      try {
        const parsed: unknown = JSON.parse(manifestRead.content);
        if (isRecord(parsed)) {
          if (typeof parsed.name === "string" && parsed.name.trim()) {
            pluginName = parsed.name.trim();
          }
          if (parsed.disabled === true) declaredDisabled = true;
        }
      } catch {
        invalidPluginJson = true;
      }

      const override = pluginOverrides.get(dirName);
      const isEnabled = override !== undefined ? override : !declaredDisabled;
      const existing = seenPluginDirs.get(dirName);
      const isShadowed = existing !== undefined;
      const id = stableId("item", `plugin:${scope}:${displayPath}`);
      contentById.set(id, manifestRead.content);

      if (!existing) {
        seenPluginDirs.set(dirName, { itemId: id, scope });
      }

      const rootHooks = await reader.resolveConfined(
        path.join(pluginDir, "hooks.json"),
        pluginDir,
        allowedRoots,
      );
      const nestedHooks = await reader.resolveConfined(
        path.join(pluginDir, "hooks", "hooks.json"),
        pluginDir,
        allowedRoots,
      );
      const misplacedHooks = !rootHooks.ok && nestedHooks.ok;

      items.push({
        id,
        category: "plugin",
        name: pluginName,
        shortPath: `${dirName}/plugin.json`,
        displayPath,
        scope,
        status: isShadowed
          ? "shadowed"
          : invalidPluginJson
            ? "error"
            : !isEnabled
              ? "disabled"
              : misplacedHooks
                ? "error"
                : "loaded",
        disclosure: "reference_only",
        bytes: manifestRead.bytes,
        expandedBytes: manifestRead.bytes,
        capBytes: null,
        truncated: false,
        truncatedBytes: 0,
        estimatedTokens: null,
        budgetDisposition: "not_applicable",
        precedenceLane: buildPrecedenceLane(
          toPrecedenceSlot(scope),
          isShadowed ? "shadowed" : isEnabled ? "active" : "disabled",
          isShadowed ? toPrecedenceSlot(existing.scope) : undefined,
        ),
        resolutionReason: isShadowed
          ? `同名プラグイン "${dirName}" が上位スコープ (${existing.scope}) に存在します。`
          : invalidPluginJson
            ? "plugin.json の JSON 構文が不正です。"
            : !isEnabled
              ? "無効化されているため配下のルール・スキル・フック・MCP は読み込まれません。"
              : misplacedHooks
                ? "hooks/hooks.json が配置されていますが、ネイティブプラグインは直下の hooks.json のみ読み込みます。"
                : "有効なプラグインバンドルです。",
        includeSegments: [],
        hasRawContent: true,
        diagnosticIds: [],
      });

      if (invalidPluginJson && !isShadowed) {
        addDiagnostic({
          severity: "critical",
          precision: "verified",
          code: "PLUGIN_INVALID_JSON",
          title: "plugin.json 構文エラー",
          summary: `${displayPath} の JSON 構文が不正なため、プラグインメタデータを解析できません。`,
          targetPath: displayPath,
          itemId: id,
          fixGuide: "plugin.json の構文エラー（カンマ・括弧・引用符）を修正してください。",
        });
      }

      if (isEnabled && !isShadowed) {
        if (misplacedHooks) {
          const misplacedPath = reader.toDisplayPath(nestedHooks.realPath, realRepoRoot);
          addDiagnostic({
            severity: "critical",
            precision: "verified",
            code: "PLUGIN_HOOKS_MISPLACED",
            title: "hooks.json 配置誤り",
            summary:
              "ネイティブプラグインに hooks/hooks.json が配置されています（プラグイン直下の hooks.json が必須のため、サイレントに無視されます）。",
            targetPath: misplacedPath,
            itemId: id,
            fixGuide: `mv ${misplacedPath} ${reader.toDisplayPath(path.join(pluginDir, "hooks.json"), realRepoRoot)}`,
          });
          hookHandlers.push({
            id: stableId("hookh", `${id}:misplaced:${misplacedPath}`),
            sourceItemId: id,
            sourcePath: misplacedPath,
            sourceLabel: `Plugin (${pluginName})`,
            scope,
            hookName: pluginName,
            event: "unknown",
            groupIndex: 0,
            handlerIndex: 0,
            enabled: false,
            matcher: null,
            timeoutSeconds: null,
            isDefaultTimeout: false,
            isMisplaced: true,
            invalidReason: {
              code: "PLUGIN_HOOKS_MISPLACED",
              message:
                "hooks/hooks.json が配置されていますが、ネイティブプラグイン直下の hooks.json のみ読み込まれます。",
            },
          });
        }

        if (rootHooks.ok) {
          await addHooksFile({ hooksFile: rootHooks.realPath, allowedRoots, scope });
        }

        const pluginMcp = await reader.resolveConfined(
          path.join(pluginDir, "mcp_config.json"),
          pluginDir,
          allowedRoots,
        );
        if (pluginMcp.ok) {
          await addMcpConfigFile({ mcpFile: pluginMcp.realPath, allowedRoots, scope });
        }

        const rulesDir = await reader.listDirEntries(path.join(pluginDir, "rules"), allowedRoots);
        if (rulesDir.ok) {
          for (const ent of rulesDir.entries) {
            if (ent.isFile && ent.name.endsWith(".md")) {
              await addRuleFile({
                filePath: path.join(rulesDir.realDir, ent.name),
                baseDir: rulesDir.realDir,
                allowedRoots,
                scope,
                standalone: ent.name === "AGENTS.md" || ent.name === "GEMINI.md",
                reasonPrefix: `Plugin (${pluginName}) から検出。`,
              });
            }
          }
        }

        const skillsDir = await reader.listDirEntries(path.join(pluginDir, "skills"), allowedRoots);
        if (skillsDir.ok) {
          for (const ent of skillsDir.entries) {
            if (ent.isDir) {
              await addSkillDir({
                skillDir: path.join(skillsDir.realDir, ent.name),
                allowedRoots,
                scope,
              });
            }
          }
        }
      }
    };

    const scanCustomizationRoot = async (params: {
      dotDir: string;
      allowedRoots: readonly string[];
      baseScope: ScopeLayer;
      declaredScope: ScopeLayer;
    }): Promise<void> => {
      const { dotDir, allowedRoots, baseScope, declaredScope } = params;

      const rulesList = await reader.listDirEntries(path.join(dotDir, "rules"), allowedRoots);
      if (rulesList.ok) {
        for (const ent of rulesList.entries) {
          if (ent.isFile && ent.name.endsWith(".md")) {
            await addRuleFile({
              filePath: path.join(rulesList.realDir, ent.name),
              baseDir: rulesList.realDir,
              allowedRoots,
              scope: baseScope,
              standalone: false,
              reasonPrefix: `${reader.toDisplayPath(dotDir, realRepoRoot)}/rules から検出。`,
            });
          }
        }
      }

      const skillsList = await reader.listDirEntries(path.join(dotDir, "skills"), allowedRoots);
      if (skillsList.ok) {
        for (const ent of skillsList.entries) {
          if (ent.isDir) {
            await addSkillDir({
              skillDir: path.join(skillsList.realDir, ent.name),
              allowedRoots,
              scope: baseScope,
            });
          }
        }
      }

      const pluginsList = await reader.listDirEntries(path.join(dotDir, "plugins"), allowedRoots);
      if (pluginsList.ok) {
        for (const ent of pluginsList.entries) {
          if (ent.isDir) {
            await addPluginDir({
              pluginDir: path.join(pluginsList.realDir, ent.name),
              allowedRoots,
              scope: baseScope,
            });
          }
        }
      }

      await addHooksFile({
        hooksFile: path.join(dotDir, "hooks.json"),
        allowedRoots,
        scope: baseScope,
      });
      await addMcpConfigFile({
        mcpFile: path.join(dotDir, "mcp_config.json"),
        allowedRoots,
        scope: baseScope,
      });

      for (const kind of ["rules", "skills", "plugins"] as const) {
        const resolvedManifest = await resolveJsonManifest({
          manifestPath: path.join(dotDir, `${kind}.json`),
          dotDir,
          repoRoot: realRepoRoot,
          allowedRoots,
          reader,
        });

        for (const blocked of resolvedManifest.blocked) {
          if (blocked.reason === "blocked_outside_root" || blocked.reason === "symlink_escape") {
            blockedCount += 1;
            coverageNotes.push(`${blocked.declaredIn}: ${blocked.rawPath} (${blocked.detail})`);
          }
          const cat: ItemCategory =
            kind === "rules" ? "rule" : kind === "skills" ? "skill" : "plugin";
          const id = stableId(
            "item",
            `blocked:${declaredScope}:${blocked.declaredIn}:${blocked.rawPath}`,
          );
          items.push({
            id,
            category: cat,
            name: path.basename(blocked.rawPath),
            shortPath: path.basename(blocked.rawPath),
            displayPath: blocked.rawPath,
            scope: declaredScope,
            status:
              blocked.reason === "not_found" || blocked.reason === "invalid_json"
                ? "error"
                : "blocked",
            disclosure:
              cat === "rule" ? "always_on" : cat === "skill" ? "metadata_only" : "reference_only",
            bytes: null,
            expandedBytes: null,
            capBytes: cat === "rule" ? AGY_RULE_FILE_CAP_BYTES : null,
            truncated: false,
            truncatedBytes: 0,
            estimatedTokens: null,
            budgetDisposition: "not_applicable",
            precedenceLane: buildPrecedenceLane(toPrecedenceSlot(declaredScope), "blocked"),
            resolutionReason: blocked.detail,
            includeSegments: [],
            hasRawContent: false,
            diagnosticIds: [],
          });
          addDiagnostic({
            severity: blocked.reason === "invalid_json" ? "critical" : "warning",
            precision: "verified",
            code: `MANIFEST_${blocked.reason.toUpperCase()}`,
            title:
              blocked.reason === "blocked_outside_root" || blocked.reason === "symlink_escape"
                ? `${kind}.json 外部パスブロック`
                : `${kind}.json 参照エラー`,
            summary: `${blocked.declaredIn}: ${blocked.detail}`,
            targetPath: blocked.rawPath,
            itemId: id,
            fixGuide: "許可ルート内のパスへ配置するか、マニフェストの参照を見直してください。",
          });
        }

        for (const ent of resolvedManifest.entries) {
          const listing = await reader.listDirEntries(ent.resolvedDir, allowedRoots);
          if (!listing.ok) continue;
          for (const child of listing.entries) {
            const fullChild = path.join(listing.realDir, child.name);
            if (
              !shouldIncludeDirectoryEntry({
                itemName: child.name,
                itemFullPath: fullChild,
                relativeSubpath: child.name,
                includeOnly: ent.includeOnly,
                exclude: ent.exclude,
              })
            ) {
              continue;
            }
            if (kind === "rules" && child.isFile && child.name.endsWith(".md")) {
              await addRuleFile({
                filePath: fullChild,
                baseDir: listing.realDir,
                allowedRoots,
                scope: declaredScope,
                standalone: false,
                reasonPrefix: `${ent.declaredIn} から検出。`,
              });
            } else if (kind === "skills" && child.isDir) {
              await addSkillDir({ skillDir: fullChild, allowedRoots, scope: declaredScope });
            } else if (kind === "plugins" && child.isDir) {
              await addPluginDir({ pluginDir: fullChild, allowedRoots, scope: declaredScope });
            }
          }
        }
      }
    };

    const ancestors = getAncestorDirs(resolvedTarget.realPath, realRepoRoot);
    for (const dir of ancestors) {
      const relLabel = reader.toDisplayPath(dir, realRepoRoot);
      for (const fileName of AGY_RULE_FILENAMES) {
        await addRuleFile({
          filePath: path.join(dir, fileName),
          baseDir: dir,
          allowedRoots: [realRepoRoot],
          scope: "workspace",
          standalone: true,
          reasonPrefix: `CWD 階層探索 (${relLabel}) で検出。`,
        });
      }
      for (const dotName of AGY_CUSTOMIZATION_DIRS) {
        const dotCandidate = path.join(dir, dotName);
        const dotResolved = await reader.resolveConfined(dotCandidate, dir, [realRepoRoot]);
        if (dotResolved.ok) {
          await scanCustomizationRoot({
            dotDir: dotResolved.realPath,
            allowedRoots: [realRepoRoot],
            baseScope: "workspace",
            declaredScope: "declared_workspace",
          });
        }
      }

      const claudeRead = await reader.readFileConfined(path.join(dir, "CLAUDE.md"), dir, [
        realRepoRoot,
      ]);
      if (claudeRead.ok) {
        const displayPath = reader.toDisplayPath(claudeRead.realPath, realRepoRoot);
        const id = stableId("item", `coexisting:${displayPath}`);
        contentById.set(id, claudeRead.content);
        items.push({
          id,
          category: "coexisting",
          name: "CLAUDE.md",
          shortPath: shortDisplayName(displayPath),
          displayPath,
          scope: "coexisting",
          status: "coexisting",
          disclosure: "reference_only",
          bytes: claudeRead.bytes,
          expandedBytes: claudeRead.bytes,
          capBytes: null,
          truncated: false,
          truncatedBytes: 0,
          estimatedTokens: null,
          budgetDisposition: "not_applicable",
          precedenceLane: buildPrecedenceLane("workspace", "absent"),
          resolutionReason:
            "Claude Code 向けの併存ファイルです。Antigravity ルール予算には含まれませんが、内容ドリフト確認用に表示しています。",
          includeSegments: [],
          hasRawContent: true,
          diagnosticIds: [],
        });
      }
    }

    if (effectiveIncludeGlobal && realGlobalRoot) {
      for (const fileName of AGY_RULE_FILENAMES) {
        await addRuleFile({
          filePath: path.join(realGlobalRoot, fileName),
          baseDir: realGlobalRoot,
          allowedRoots: [realGlobalRoot],
          scope: "global",
          standalone: true,
          reasonPrefix: "Global (~/.gemini/config) から検出。",
        });
      }
      await scanCustomizationRoot({
        dotDir: realGlobalRoot,
        allowedRoots: [realGlobalRoot],
        baseScope: "global",
        declaredScope: "declared_global",
      });
    }

    const eligibleRules = items.filter(
      (it) =>
        it.category === "rule" &&
        it.status === "loaded" &&
        it.disclosure === "always_on" &&
        it.scope !== "builtin" &&
        it.estimatedTokens !== null,
    );
    let totalInlineTokens = eligibleRules.reduce((sum, it) => sum + (it.estimatedTokens ?? 0), 0);

    if (totalInlineTokens > AGY_RULES_BUDGET_TOKENS) {
      const sortedLargest = [...eligibleRules].sort(
        (a, b) => (b.estimatedTokens ?? 0) - (a.estimatedTokens ?? 0),
      );
      for (const rule of sortedLargest) {
        if (totalInlineTokens <= AGY_RULES_BUDGET_TOKENS) break;
        rule.budgetDisposition = "pointer_demoted";
        rule.status = "pointer_demoted";
        totalInlineTokens -= rule.estimatedTokens ?? 0;
        rule.resolutionReason = `${rule.resolutionReason} 予算 (${AGY_RULES_BUDGET_TOKENS.toLocaleString()} est. tokens) 超過のため最大ルールからポインタ参照へ降格（推定）。`;
      }
    }

    const utilizationPercent = Math.round((totalInlineTokens / AGY_RULES_BUDGET_TOKENS) * 100);
    const segments: BudgetSegment[] = eligibleRules
      .sort((a, b) => (b.estimatedTokens ?? 0) - (a.estimatedTokens ?? 0))
      .map((r) => ({
        itemId: r.id,
        label: r.name,
        scope: r.scope,
        estimatedTokens: r.estimatedTokens ?? 0,
        disposition: r.budgetDisposition === "pointer_demoted" ? "pointer_demoted" : "inline",
      }));

    const demotedCount = segments.filter((s) => s.disposition === "pointer_demoted").length;
    if (demotedCount > 0 || totalInlineTokens >= AGY_RULES_BUDGET_TOKENS * AGY_BUDGET_WARN_RATIO) {
      addDiagnostic({
        severity: "warning",
        precision: "estimated",
        code: demotedCount > 0 ? "RULES_BUDGET_DEMOTED" : "RULES_BUDGET_HIGH",
        title:
          demotedCount > 0
            ? `ルール予算超過（${demotedCount}件降格）`
            : `常時ルール予算 ${utilizationPercent}%`,
        summary:
          demotedCount > 0
            ? `推定トークン合計が 20,000 を超過したため、サイズの大きい ${demotedCount} 件がポインタ参照へ降格されました。`
            : `常時ロード系ルールの推定合計が ${utilizationPercent}% (${totalInlineTokens.toLocaleString()} / 20,000 est. tokens) に達しています。`,
        targetPath: "Always-On",
        itemId: segments[0]?.itemId ?? null,
        metricLabel: `${totalInlineTokens.toLocaleString()} / 20,000`,
        fixGuide:
          "作業固有の長文ルールを .agents/skills/ や model_decision ルールへ切り出し、常時ロード量を削減してください。",
      });
    }

    const severityRank = { critical: 0, warning: 1, trim: 2 };
    diagnostics.sort((a, b) => severityRank[a.severity] - severityRank[b.severity]);

    const availableCwds = await reader.listRepoDirectories(realRepoRoot);
    const targetCwdDisplay = reader.toDisplayPath(resolvedTarget.realPath, realRepoRoot);
    if (!availableCwds.includes(targetCwdDisplay)) {
      availableCwds.push(targetCwdDisplay);
      availableCwds.sort();
    }

    const snapshotId = `snap_${crypto.randomBytes(12).toString("hex")}`;
    const coverageStatus = blockedCount > 0 ? ("partial" as const) : ("complete" as const);
    const manifestItems: HarnessManifestItem[] = [...items]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((it) => {
        const rawForDigest = contentById.get(it.id);
        const contentDigest =
          rawForDigest !== undefined
            ? crypto.createHash("sha256").update(rawForDigest, "utf8").digest("hex").slice(0, 16)
            : null;
        return {
          id: it.id,
          category: it.category,
          name: it.name,
          displayPath: it.displayPath,
          scope: it.scope,
          status: it.status,
          disclosure: it.disclosure,
          bytes: it.bytes,
          expandedBytes: it.expandedBytes,
          truncated: it.truncated,
          estimatedTokens: it.estimatedTokens,
          budgetDisposition: it.budgetDisposition,
          contentDigest,
        };
      });

    const canonicalManifestBody = {
      manifestVersion: 1 as const,
      adapterId: AGY_ADAPTER_ID,
      repoName: path.basename(realRepoRoot),
      targetCwd: targetCwdDisplay,
      includeGlobal: effectiveIncludeGlobal,
      coverageStatus,
      budgetCapTokens: AGY_RULES_BUDGET_TOKENS,
      budgetUsedTokens: totalInlineTokens,
      items: manifestItems,
    };
    const manifestHash = crypto
      .createHash("sha256")
      .update(JSON.stringify(canonicalManifestBody), "utf8")
      .digest("hex")
      .slice(0, 16);
    const manifest: HarnessManifest = {
      ...canonicalManifestBody,
      manifestHash,
    };

    return {
      snapshot: {
        schemaVersion: 1,
        snapshotId,
        adapterId: AGY_ADAPTER_ID,
        generatedAt: new Date().toISOString(),
        repoName: path.basename(realRepoRoot),
        targetCwd: targetCwdDisplay,
        availableCwds,
        includeGlobal: effectiveIncludeGlobal,
        globalAvailable,
        coverage: {
          status: coverageStatus,
          blockedCount,
          notes: coverageNotes,
        },
        budget: {
          capTokens: AGY_RULES_BUDGET_TOKENS,
          estimatedUsedTokens: totalInlineTokens,
          utilizationPercent,
          precision: "estimated",
          estimator: TOKEN_ESTIMATOR_ID,
          segments,
        },
        items,
        diagnostics,
        manifest,
      },
      contentById,
      hookHandlers,
    };
  },
};
