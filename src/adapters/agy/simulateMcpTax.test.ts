import { describe, expect, it } from "vitest";
import { simulateMcpSchemaCost } from "./simulateMcpTax.js";

describe("simulateMcpSchemaCost", () => {
  it("computes BPE totals, what-if deltas, and partial coverage for nextCursor", () => {
    const toolsList = {
      nextCursor: "page2",
      tools: [
        {
          name: "search_documents",
          description: "Search across workspace docs.",
          inputSchema: {
            type: "object",
            properties: {
              query: { type: "string" },
              limit: { type: "number" },
              filters: { type: "object" },
            },
          },
        },
        {
          name: "ping",
          description: "Check status.",
          inputSchema: { type: "object", properties: {} },
        },
      ],
    };

    const res = simulateMcpSchemaCost({
      snapshotId: "snap_1",
      serverItemId: "mcp_1",
      toolsList,
      excludedToolNames: ["search_documents"],
    });

    expect(res.tokenizer).toBe("bpe-o200k_base");
    expect(res.coverage).toBe("partial");
    expect(res.hasNextCursor).toBe(true);
    expect(res.totalTools).toBe(2);
    expect(res.excludedCount).toBe(1);
    expect(res.baselineSchemaTokens).toBeGreaterThan(res.scenarioSchemaTokens);
    expect(res.deltaEagerTokens).toBe(res.baselineSchemaTokens - res.scenarioSchemaTokens);
    expect(res.tools[0].name).toBe("search_documents");
    expect(res.tools[0].paramCount).toBe(3);
    expect(JSON.stringify(res)).not.toContain("Search across workspace docs.");
  });

  it("rejects excessive JSON depth", () => {
    let deep: Record<string, unknown> = { name: "x" };
    for (let i = 0; i < 20; i += 1) {
      deep = { child: deep };
    }
    expect(() =>
      simulateMcpSchemaCost({
        snapshotId: "snap_1",
        serverItemId: "mcp_1",
        toolsList: { tools: [deep] },
      }),
    ).toThrow(/深さ上限/);
  });

  it("rejects invalid toolsList shapes and excessive tool counts", () => {
    expect(() =>
      simulateMcpSchemaCost({
        snapshotId: "snap_1",
        serverItemId: "mcp_1",
        toolsList: { wrong: true },
      }),
    ).toThrow(/tools/);

    const tooMany = Array.from({ length: 301 }, (_, i) => ({ name: `t_${i}` }));
    expect(() =>
      simulateMcpSchemaCost({
        snapshotId: "snap_1",
        serverItemId: "mcp_1",
        toolsList: { tools: tooMany },
      }),
    ).toThrow(/ツール数上限/);
  });
});
