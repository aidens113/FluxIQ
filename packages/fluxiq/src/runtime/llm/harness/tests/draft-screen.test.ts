// run-mulxk0ro-36bf090d: the wrong-answer repair extends the Flow that ran, the
// Flow's nodes become the draft the model is shown, and a web click, type or
// keypress step carries its resolved locator under `selector` -- a key the web
// domain denies. The first decision of the repair was refused while it was
// being built, before any provider call, and the run recorded only
// `flow_bootstrap.unexpected_error`.
import { describe, expect, it } from "vitest";
import type { JsonValue } from "../../../../core/index.ts";
import { automationStudioLlmValueWithoutDeniedKeys, screenAutomationStudioLlmEvidence } from "../index.ts";

const WEB_DENIED_EVIDENCE_KEYS = ["html", "innerHtml", "outerHtml", "pageSource", "cookies", "headers", "selector"] as const;
const LOCATOR = "#kf-search > input.q";

// t625: the one walk the draft entry and a repair's `yourSubflow` (`project-agents/dispatch/run-brief.ts`) share.
describe("a value the Flow authored, shown without the domain's denied keys", () => {
  it("drops every denied key at any depth, matched as the screen matches keys, counts them and leaves the value given untouched", () => {
    const given: JsonValue = { selector: LOCATOR, element: { accessibleName: "Search Marketplace", Selector: LOCATOR }, fields: [{ name: "price", selector: ".p" }] };
    const { value, withheld } = automationStudioLlmValueWithoutDeniedKeys(given, WEB_DENIED_EVIDENCE_KEYS);
    expect(withheld).toBe(3);
    expect(value).toEqual({ element: { accessibleName: "Search Marketplace" }, fields: [{ name: "price" }] });
    expect(screenAutomationStudioLlmEvidence(value, WEB_DENIED_EVIDENCE_KEYS).deniedKey).toBe(false);
    expect(JSON.stringify(given)).toContain(LOCATOR);
  });

  it("returns the value itself when it removed nothing, or when the domain denies nothing", () => {
    const clean: JsonValue = { text: "dining table", element: { accessibleName: "Search Marketplace" } };
    expect(automationStudioLlmValueWithoutDeniedKeys(clean, WEB_DENIED_EVIDENCE_KEYS)).toEqual({ value: clean, withheld: 0 });
    expect(automationStudioLlmValueWithoutDeniedKeys(clean, WEB_DENIED_EVIDENCE_KEYS).value).toBe(clean);
    const located: JsonValue = { selector: LOCATOR };
    expect(automationStudioLlmValueWithoutDeniedKeys(located, []).value).toBe(located);
  });
});
