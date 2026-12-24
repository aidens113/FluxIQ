import { describe, expect, it } from "vitest";
import { buildCuratedPurchaseFrame, parseVerbNetXmlDocuments } from "../verbnet-frames.ts";

function hasFact(facts: readonly { readonly predicate: string; readonly args: readonly { readonly kind: string; readonly value?: unknown }[] }[], predicate: string, values: readonly unknown[]): boolean {
  return facts.some((fact) => fact.predicate === predicate && values.every((value, index) => fact.args[index]?.kind === "literal" && fact.args[index].value === value));
}

describe("VerbNet offline training input", () => {
  it("normalizes verb slots, semantic phases, and state transitions", () => {
    const xml = `<VNCLASS ID="buy-13.5.1"><MEMBERS><MEMBER name="buy"/><MEMBER name="purchase"/></MEMBERS><THEMROLES><THEMROLE type="Agent"><SELRESTRS><SELRESTR Value="+" type="animate"/></SELRESTRS></THEMROLE><THEMROLE type="Theme"/></THEMROLES><FRAMES><FRAME><SYNTAX><NP value="Agent"/><V/><NP value="Theme"/></SYNTAX><SEMANTICS><PRED value="has_possession"><ARGS><ARG type="Event" value="end(E)"/><ARG type="ThemRole" value="Agent"/><ARG type="ThemRole" value="Theme"/></ARGS></PRED><PRED value="available"><ARGS><ARG type="Event" value="start(E)"/><ARG type="ThemRole" value="Theme"/></ARGS></PRED></SEMANTICS></FRAME></FRAMES><VNSUBCLASS ID="buy-13.5.1-1"><MEMBERS><MEMBER name="acquire"/></MEMBERS></VNSUBCLASS></VNCLASS>`;
    const result = parseVerbNetXmlDocuments([{ name: "buy.xml", xml }]);
    expect(hasFact(result.facts, "action_frame_role", ["buy-13.5.1.frame_01", "Agent", true, "animate:+"])).toBe(true);
    expect(result.facts.some((fact) => fact.predicate === "action_frame_precondition")).toBe(true);
    expect(result.facts.some((fact) => fact.predicate === "action_frame_effect")).toBe(true);
    expect(result.lexicon.some((entry) => entry.concept === "purchase")).toBe(true);
    expect(result.stats.classes).toBe(2);
  });

  it("contains the requested Buyer, Item and Price slots with availability and ownership states", () => {
    const facts = buildCuratedPurchaseFrame();
    expect(hasFact(facts, "action_frame_role", ["purchase.standard", "Price", true, ""])).toBe(true);
    expect(hasFact(facts, "action_frame_precondition", ["purchase.standard", "item_available", "Item"])).toBe(true);
    expect(hasFact(facts, "action_frame_effect", ["purchase.standard", "owned", "Item"])).toBe(true);
  });
});
