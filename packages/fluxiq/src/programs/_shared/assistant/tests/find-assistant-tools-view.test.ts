// A tool search with no limit returns every match while they fit the model-view allowance, and says
// plainly what it left out past it (it once returned at most eight).
import { describe, expect, it } from "vitest";
import type { AssistantToolEntry } from "@fluxiq/contracts/program-api-inputs";
import { findAssistantTools, findAssistantToolsView } from "../index.ts";

function tool(endpoint: string, summary: string): AssistantToolEntry {
  return { name: `automation-studio__${endpoint}`, programId: "automation-studio", endpoint, summary, phrases: ["flow"], consequence: "read", contextArgs: {}, inputSchema: { type: "object" } };
}

describe("a tool search with no limit", () => {
  it("returns every match while they fit, past the old eight", () => {
    const tools = Array.from({ length: 30 }, (_, index) => tool(`flow-${String(index).padStart(2, "0")}`, "Does a thing with a Flow."));
    const view = findAssistantToolsView(tools, "flow");
    expect(view.tools).toHaveLength(30);
    expect(view.leftOut).toBe(0);
    expect(view.note).toBeUndefined();
    expect(findAssistantTools(tools, "flow")).toHaveLength(30);
  });

  it("returns the best matches that fit past the allowance, and says how many it left out", () => {
    const tools = Array.from({ length: 100 }, (_, index) => tool(`flow-${String(index).padStart(3, "0")}`, `A Flow tool. ${"detail ".repeat(2_000)}`));
    const view = findAssistantToolsView(tools, "flow");
    expect(view.leftOut).toBeGreaterThan(0);
    expect(view.tools.length + view.leftOut).toBe(100);
    expect(view.tools[0]!.endpoint).toBe("flow-000");
    expect(view.note).toContain(`${view.leftOut} more matching tools`);
    expect(view.note).toContain("estimated");
  });

  it("still honours a limit a caller names", () => {
    const tools = Array.from({ length: 30 }, (_, index) => tool(`flow-${index}`, "A Flow tool."));
    expect(findAssistantTools(tools, "flow", 3)).toHaveLength(3);
    expect(findAssistantToolsView(tools, "flow", 3).leftOut).toBe(27);
  });
});
