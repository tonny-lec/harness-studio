import { TOKEN_ESTIMATOR_ID, estimateTokens } from "../../core/tokens.js";
import type { McpSchemaCostResponse, McpToolCostItem } from "../../core/types.js";

const MAX_MCP_TOOLS = 300;
const MAX_JSON_DEPTH = 16;

function isRecord(val: unknown): val is Record<string, unknown> {
  return val !== null && typeof val === "object" && !Array.isArray(val);
}

function checkDepth(value: unknown, current: number): boolean {
  if (current > MAX_JSON_DEPTH) return false;
  if (Array.isArray(value)) {
    return value.every((item) => checkDepth(item, current + 1));
  }
  if (isRecord(value)) {
    return Object.values(value).every((v) => checkDepth(v, current + 1));
  }
  return true;
}

function firstLine(text: string): string {
  const idx = text.indexOf("\n");
  return idx === -1 ? text.slice(0, 120) : text.slice(0, Math.min(idx, 120));
}

function countSchemaParams(inputSchema: unknown): number {
  if (!isRecord(inputSchema)) return 0;
  if (!isRecord(inputSchema.properties)) return 0;
  return Object.keys(inputSchema.properties).length;
}

interface ExtractedTools {
  rawTools: unknown[];
  hasNextCursor: boolean;
}

function extractToolsList(input: unknown): ExtractedTools {
  if (Array.isArray(input)) {
    return { rawTools: input, hasNextCursor: false };
  }
  if (isRecord(input)) {
    if (Array.isArray(input.tools)) {
      const hasNextCursor =
        typeof input.nextCursor === "string" && input.nextCursor.trim().length > 0;
      return { rawTools: input.tools, hasNextCursor };
    }
    if (isRecord(input.result) && Array.isArray(input.result.tools)) {
      const hasNextCursor =
        typeof input.result.nextCursor === "string" && input.result.nextCursor.trim().length > 0;
      return { rawTools: input.result.tools, hasNextCursor };
    }
  }
  throw new Error(
    'tools/list JSON は { "tools": [...] }、{ "result": { "tools": [...] } }、または配列形式が必要です。',
  );
}

export function simulateMcpSchemaCost(params: {
  snapshotId: string;
  serverItemId: string;
  toolsList: unknown;
  excludedToolNames?: readonly string[];
}): McpSchemaCostResponse {
  const { snapshotId, serverItemId, toolsList } = params;

  if (!checkDepth(toolsList, 0)) {
    throw new Error(`JSON のネスト深さ上限 (${MAX_JSON_DEPTH}) を超過しています。`);
  }

  const { rawTools, hasNextCursor } = extractToolsList(toolsList);
  if (rawTools.length > MAX_MCP_TOOLS) {
    throw new Error(`ツール数上限 (${MAX_MCP_TOOLS}) を超過しています。`);
  }

  const excludedSet = new Set(params.excludedToolNames ?? []);
  const warnings: string[] = [];
  if (hasNextCursor) {
    warnings.push("nextCursor が含まれているため、全ツールの取得が完了していません（部分）。");
  }

  const baselineIndexEntries: Array<{ name: string; description: string }> = [];
  const baselineFullEntries: Array<{
    name: string;
    description: string;
    inputSchema: Record<string, unknown>;
  }> = [];
  const scenarioIndexEntries: Array<{ name: string; description: string }> = [];
  const scenarioFullEntries: Array<{
    name: string;
    description: string;
    inputSchema: Record<string, unknown>;
  }> = [];

  const tools: McpToolCostItem[] = [];
  let missingSchemaCount = 0;

  for (let i = 0; i < rawTools.length; i += 1) {
    const raw = rawTools[i];
    if (!isRecord(raw) || typeof raw.name !== "string" || raw.name.trim().length === 0) {
      throw new Error(`tools[${i}] に有効な name 文字列がありません。`);
    }
    const name = raw.name.trim();
    const description = typeof raw.description === "string" ? raw.description : "";
    const schemaObj = isRecord(raw.inputSchema) ? raw.inputSchema : {};
    if (!isRecord(raw.inputSchema)) {
      missingSchemaCount += 1;
    }

    const indexEntry = { name, description: firstLine(description) };
    const fullEntry = { name, description, inputSchema: schemaObj };
    const excluded = excludedSet.has(name);

    baselineIndexEntries.push(indexEntry);
    baselineFullEntries.push(fullEntry);
    if (!excluded) {
      scenarioIndexEntries.push(indexEntry);
      scenarioFullEntries.push(fullEntry);
    }

    const indexTokens = estimateTokens(JSON.stringify(indexEntry));
    const descriptionTokens = estimateTokens(description);
    const schemaTokens = estimateTokens(JSON.stringify(schemaObj));
    const totalTokens = estimateTokens(JSON.stringify(fullEntry));
    const paramCount = countSchemaParams(schemaObj);

    tools.push({
      name,
      excluded,
      indexTokens,
      descriptionTokens,
      schemaTokens,
      totalTokens,
      paramCount,
    });
  }

  if (missingSchemaCount > 0) {
    warnings.push(`${missingSchemaCount} 件のツールで inputSchema が未指定です。`);
  }

  tools.sort((a, b) => b.totalTokens - a.totalTokens);

  const baselineIndexTokens =
    baselineIndexEntries.length > 0 ? estimateTokens(JSON.stringify(baselineIndexEntries)) : 0;
  const baselineSchemaTokens =
    baselineFullEntries.length > 0 ? estimateTokens(JSON.stringify(baselineFullEntries)) : 0;
  const scenarioIndexTokens =
    scenarioIndexEntries.length > 0 ? estimateTokens(JSON.stringify(scenarioIndexEntries)) : 0;
  const scenarioSchemaTokens =
    scenarioFullEntries.length > 0 ? estimateTokens(JSON.stringify(scenarioFullEntries)) : 0;

  const deltaEagerTokens = Math.max(0, baselineSchemaTokens - scenarioSchemaTokens);
  const deltaPercent =
    baselineSchemaTokens > 0 ? Math.round((deltaEagerTokens / baselineSchemaTokens) * 100) : 0;

  return {
    snapshotId,
    serverItemId,
    tokenizer: TOKEN_ESTIMATOR_ID,
    serializationVersion: "json-compact-v1",
    coverage: hasNextCursor ? "partial" : "complete",
    hasNextCursor,
    totalTools: tools.length,
    excludedCount: tools.filter((t) => t.excluded).length,
    baselineIndexTokens,
    baselineSchemaTokens,
    scenarioIndexTokens,
    scenarioSchemaTokens,
    deltaEagerTokens,
    deltaPercent,
    tools,
    warnings,
  };
}
