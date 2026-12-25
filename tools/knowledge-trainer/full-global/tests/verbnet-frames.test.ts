import { describe, expect, it } from "vitest";
import { buildCuratedPurchaseFrame, parseVerbNetArchiveBuffer, parseVerbNetXmlDocuments, readCachedVerbNetArchive } from "../verbnet-frames.ts";

function hasFact(facts: readonly { readonly predicate: string; readonly args: readonly { readonly kind: string; readonly value?: unknown }[] }[], predicate: string, values: readonly unknown[]): boolean {
  return facts.some((fact) => fact.predicate === predicate && values.every((value, index) => fact.args[index]?.kind === "literal" && fact.args[index].value === value));
}

describe("VerbNet offline training input", () => {
  it("normalizes verb slots, legacy semantic phases, and state transitions", () => {
    const xml = `<VNCLASS ID="buy-13.5.1"><MEMBERS><MEMBER name="buy"/><MEMBER name="purchase"/></MEMBERS><THEMROLES><THEMROLE type="Agent"><SELRESTRS><SELRESTR Value="+" type="animate"/></SELRESTRS></THEMROLE><THEMROLE type="Theme"/></THEMROLES><FRAMES><FRAME><SYNTAX><NP value="Agent"/><V/><NP value="Theme"/></SYNTAX><SEMANTICS><PRED value="has_possession"><ARGS><ARG type="Event" value="end(E)"/><ARG type="ThemRole" value="Agent"/><ARG type="ThemRole" value="Theme"/></ARGS></PRED><PRED value="available"><ARGS><ARG type="Event" value="start(E)"/><ARG type="ThemRole" value="Theme"/></ARGS></PRED></SEMANTICS></FRAME></FRAMES><VNSUBCLASS ID="buy-13.5.1-1"><MEMBERS><MEMBER name="acquire"/></MEMBERS></VNSUBCLASS></VNCLASS>`;
    const result = parseVerbNetXmlDocuments([{ name: "buy.xml", xml }]);
    expect(hasFact(result.facts, "action_frame_role", ["buy-13.5.1.frame_01", "Agent", true, "animate:+"])).toBe(true);
    expect(result.facts.some((fact) => fact.predicate === "action_frame_precondition")).toBe(true);
    expect(result.facts.some((fact) => fact.predicate === "action_frame_effect")).toBe(true);
    expect(result.lexicon.some((entry) => entry.concept === "purchase")).toBe(true);
    expect(result.stats.classes).toBe(2);
  });

  it("preserves bool='!' negation and parses VerbNet 3.4 e1/e2/ë3/e4 subevent timelines", () => {
    const xml = `<VNCLASS ID="put-9.1"><MEMBERS><MEMBER name="put"/></MEMBERS><FRAMES><FRAME><SYNTAX><NP value="Agent"/><V/><NP value="Theme"/></SYNTAX><SEMANTICS>` +
      `<PRED value="has_location"><ARGS><ARG type="Event" value="e1"/><ARG type="ThemRole" value="Theme "/><ARG type="PredSpecific" value="Initial_Location"/></ARGS></PRED>` +
      `<PRED value="do"><ARGS><ARG type="Event" value="e2"/><ARG type="ThemRole" value="Agent"/></ARGS></PRED>` +
      `<PRED value="motion"><ARGS><ARG type="Event" value="ë3"/><ARG type="ThemRole" value="Theme"/><ARG type="PredSpecific" value="Trajectory"/></ARGS></PRED>` +
      `<PRED bool="!" value="has_location"><ARGS><ARG type="Event" value="ë3"/><ARG type="ThemRole" value="Theme"/><ARG type="PredSpecific" value="Initial_Location"/></ARGS></PRED>` +
      `<PRED value="has_location"><ARGS><ARG type="Event" value="e4"/><ARG type="ThemRole" value="Theme"/><ARG type="ThemRole" value="Destination"/></ARGS></PRED>` +
      `<PRED value="cause"><ARGS><ARG type="Event" value="e2"/><ARG type="Event" value="ë3"/></ARGS></PRED>` +
      `</SEMANTICS></FRAME></FRAMES></VNCLASS>` +
      `<VNCLASS ID="get-13.5.1"><MEMBERS><MEMBER name="get"/></MEMBERS><FRAMES><FRAME><SYNTAX><NP value="Agent"/><V/><NP value="Theme"/></SYNTAX><SEMANTICS>` +
      `<PRED value="has_possession"><ARGS><ARG type="Event" value="e1"/><ARG type="ThemRole" value="Source"/><ARG type="ThemRole" value="Theme"/></ARGS></PRED>` +
      `<PRED bool="!" value="has_possession"><ARGS><ARG type="Event" value="e1"/><ARG type="ThemRole" value="Agent"/><ARG type="ThemRole" value="Theme"/></ARGS></PRED>` +
      `<PRED value="transfer"><ARGS><ARG type="Event" value="e2"/><ARG type="ThemRole" value="Agent"/><ARG type="ThemRole" value="Theme"/><ARG type="ThemRole" value="Source"/></ARGS></PRED>` +
      `<PRED value="cause"><ARGS><ARG type="Event" value="e2"/><ARG type="Event" value="e3"/></ARGS></PRED>` +
      `<PRED value="has_possession"><ARGS><ARG type="Event" value="e3"/><ARG type="ThemRole" value="Agent"/><ARG type="ThemRole" value="Theme"/></ARGS></PRED>` +
      `<PRED bool="!" value="has_possession"><ARGS><ARG type="Event" value="e3"/><ARG type="ThemRole" value="Source"/><ARG type="ThemRole" value="Theme"/></ARGS></PRED>` +
      `</SEMANTICS></FRAME></FRAMES></VNCLASS>`;

    const result = parseVerbNetXmlDocuments([{ name: "vn34.xml", xml }]);

    // put-9.1: e1 -> start (precondition), e2 & ë3 -> during (normalized to e3), e4 -> end (effect), cause -> unspecified
    expect(hasFact(result.facts, "action_frame_precondition", ["put-9.1.frame_01", "has_location", "Event:e1,PredSpecific:Initial_Location,ThemRole:Theme"])).toBe(true);
    expect(hasFact(result.facts, "action_frame_semantics", ["put-9.1.frame_01", "!has_location", "Event:e3,PredSpecific:Initial_Location,ThemRole:Theme", "during"])).toBe(true);
    expect(hasFact(result.facts, "action_frame_effect", ["put-9.1.frame_01", "has_location", "Event:e4,ThemRole:Destination,ThemRole:Theme"])).toBe(true);
    expect(hasFact(result.facts, "action_frame_semantics", ["put-9.1.frame_01", "cause", "Event:e2,Event:e3", "unspecified"])).toBe(true);

    // get-13.5.1: preserves negated preconditions and negated effects
    expect(hasFact(result.facts, "action_frame_precondition", ["get-13.5.1.frame_01", "!has_possession", "Event:e1,ThemRole:Agent,ThemRole:Theme"])).toBe(true);
    expect(hasFact(result.facts, "action_frame_effect", ["get-13.5.1.frame_01", "has_possession", "Event:e3,ThemRole:Agent,ThemRole:Theme"])).toBe(true);
    expect(hasFact(result.facts, "action_frame_effect", ["get-13.5.1.frame_01", "!has_possession", "Event:e3,ThemRole:Source,ThemRole:Theme"])).toBe(true);
  });

  it("extracts thousands of real preconditions, effects, and negated predicates from the cached VerbNet 3.4 archive", async () => {
    const cached = await readCachedVerbNetArchive();
    if (cached === undefined) {
      return;
    }
    const result = parseVerbNetArchiveBuffer(cached);
    const preconditions = result.facts.filter((fact) => fact.predicate === "action_frame_precondition");
    const effects = result.facts.filter((fact) => fact.predicate === "action_frame_effect");
    const negatedSemantics = result.facts.filter(
      (fact) =>
        fact.predicate === "action_frame_semantics" &&
        fact.args[1]?.kind === "literal" &&
        typeof fact.args[1].value === "string" &&
        fact.args[1].value.startsWith("!")
    );
    expect(preconditions.length).toBeGreaterThan(1_000);
    expect(effects.length).toBeGreaterThan(1_000);
    expect(negatedSemantics.length).toBeGreaterThan(500);
  });

  it("contains the requested Buyer, Item and Price slots with availability and ownership states", () => {
    const facts = buildCuratedPurchaseFrame();
    expect(hasFact(facts, "action_frame_role", ["purchase.standard", "Price", true, ""])).toBe(true);
    expect(hasFact(facts, "action_frame_precondition", ["purchase.standard", "item_available", "Item"])).toBe(true);
    expect(hasFact(facts, "action_frame_effect", ["purchase.standard", "owned", "Item"])).toBe(true);
  });
});
