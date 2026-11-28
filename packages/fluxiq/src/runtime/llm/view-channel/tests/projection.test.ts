import { describe, expect, it } from "vitest";
import { automationStudioLlmEvidenceContextWindow } from "../../context-window.ts";
import { automationStudioLlmPageChannelProjection } from "../index.ts";
const result = (callId: string, key: string, text: string) => ({ callId, toolId: "neutral.read", value: { pageView: { key, lines: [{ key: "record", text }] }, outcome: callId } });
describe("legacy channel migration to whole current views", () => {
  it("clears an unavailable latest view and judge witness while preserving the historical receipt", () => {
    const captured = result("a", "target", "earlier captured state");
    const original = JSON.stringify(captured);
    const window = automationStudioLlmEvidenceContextWindow([captured, { callId: "b", toolId: "neutral.act", value: { pageView: null, judgeState: null, viewStatus: "unavailable" } }], ["pageView", "judgeState"]);
    const current = window.find((entry) => entry.toolId === "core.current_view")!;
    expect(current.value).toMatchObject({ groups: [{ callId: "b", value: { pageView: null, judgeState: null } }] });
    expect(JSON.stringify(current)).not.toContain("earlier captured state");
    expect(JSON.stringify(captured)).toBe(original);
  });
  it("delivers the latest whole view beyond any old budget, without previous targets or differences", () => {
    const old = result("a", "first", "earlier target");
    const next = result("b", "second", "current target ".repeat(100));
    const projected = automationStudioLlmPageChannelProjection([old, next], { member: "pageView", budgetChars: 1 });
    expect(projected.split.size).toBe(0);
    expect(projected.window?.toolId).toBe("core.current_view");
    expect(JSON.stringify(projected.window)).toContain(next.value.pageView.lines[0]!.text);
    expect(JSON.stringify(projected.window)).not.toContain("earlier target");
    expect(old.value.pageView.key).toBe("first");
  });
  it("keeps historical references immutable and the full current view on every request", () => {
    const old = result("a", "target", "before");
    const first = automationStudioLlmEvidenceContextWindow([old], [], { member: "pageView", budgetChars: 1 });
    const later = automationStudioLlmEvidenceContextWindow([old, result("b", "target", "after")], [], { member: "pageView", budgetChars: 1 });
    expect(first[0]).toEqual(later[0]);
    expect(JSON.stringify(later.find((entry) => entry.toolId === "core.current_view"))).toContain("after");
    expect(later.some((entry) => entry.toolId === "core.page_window")).toBe(false);
  });
});
