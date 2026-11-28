import { describe, expect, it, vi } from "vitest";
import { automationStudioLlmPageChannelBinding } from "../index.ts";
const context = { projectId: "p", flowId: "f" };
describe("deprecated channel declaration", () => {
  it("maps the member onto generic view keys, preserves calls and never offers or invokes a capture tool", async () => {
    const fullPage = vi.fn(async () => undefined);
    const executeTool = vi.fn(async () => ({ ok: true }));
    const loop = { tools: [{ toolId: "neutral.act" }], observedStateKeys: ["state"], executeTool };
    const bound = automationStudioLlmPageChannelBinding(loop, { member: "pageView", budgetChars: 1, fullPage }, context);
    expect(bound.observedStateKeys).toEqual(["state", "pageView"]);
    expect(bound.tools).toBe(loop.tools);
    expect(bound.pageChannel).toBeUndefined();
    await bound.executeTool();
    expect(executeTool).toHaveBeenCalledOnce();
    expect(fullPage).not.toHaveBeenCalled();
  });
  it("preserves undeclared bindings and validates the carried member", () => {
    const loop = { tools: [], executeTool: async () => ({ ok: true }) };
    expect(automationStudioLlmPageChannelBinding(loop, undefined, context)).toBe(loop);
    expect(() => automationStudioLlmPageChannelBinding(loop, { member: "view.path" }, context)).toThrow(/member is invalid/u);
  });
});
