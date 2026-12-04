import type { AssistantToolEntry } from "@fluxiq/contracts/program-api-inputs";
import { describe, expect, it } from "vitest";
import { modelViewTokens, MODEL_VIEW_ALLOWANCE_TOKENS } from "../../../../model-presentation/index.ts";
import { panelAssistantPageTools } from "../page-tools.ts";

function tool(name: string, weight = 1): AssistantToolEntry {
  return { name, programId: "p", endpoint: "/x", summary: `does ${name}`, phrases: [], consequence: "per-call", contextArgs: { flowId: "flowId" }, inputSchema: { type: "object", properties: { text: { type: "string", description: "w ".repeat(weight) } } } } as unknown as AssistantToolEntry;
}

describe("the page's tools the assistant is offered", () => {
  it("t1131 finding 16: lists every fitting tool while they fit the one allowance, with no count of tools", () => {
    const tools = Array.from({ length: 40 }, (_, index) => tool(`tool_${index}`));
    const listed = panelAssistantPageTools(tools, { flowId: "f" }, () => []);
    expect(listed).toHaveLength(40);
  });

  it("t1131 finding 16: past the allowance it keeps the leading fits whole and drops the rest, never a part of one", () => {
    const tools = Array.from({ length: 60 }, (_, index) => tool(`tool_${index}`, 400));
    const listed = panelAssistantPageTools(tools, { flowId: "f" }, () => []);
    expect(listed.length).toBeGreaterThan(0);
    expect(listed.length).toBeLessThan(60);
    expect(modelViewTokens(listed)).toBeLessThanOrEqual(MODEL_VIEW_ALLOWANCE_TOKENS);
    expect(new Set(listed.map((entry) => entry.name)).size).toBe(listed.length);
  });
});
