// Which values a client's own text is screened for: the ones of the views a
// call saw that the model is not shown, and no other call's or session's.

import { environmentTextHoldsValue } from "@fluxiq/contracts/environment-nodes";
import { describe, expect, it } from "vitest";
import { kioskEnvironment, kioskNode } from "../../tests/made-up-environment.ts";
import { environmentClientHeldValues } from "../index.ts";

const holds = (seen: readonly unknown[], text: string): boolean => environmentTextHoldsValue(text, environmentClientHeldValues(kioskEnvironment, seen));
const view = (over: Record<string, unknown> = {}) => ({ settled: true, nodes: [kioskNode("ref-77", { role: "button", text: "Pay", handle: "desk-5521", pin: "4321", area: { x: 640, y: 2, width: 3, height: 4 } }, ["pay"], { secret: ["pin"] })], ...over });

describe("the values a client's text is screened for", () => {
  it("are every ref, every secret and every value of an attribute the model is not shown", () => {
    for (const text of ["at ref-77", "on desk-5521", "code 4321", "near 640"]) expect(holds([view()], text), text).toBe(true);
    for (const text of ["Pay", "the button", "nothing here"]) expect(holds([view()], text), text).toBe(false);
  });

  it("are none the model reads anyway: a shown value, a view's context, or a word the kiosk itself gives it", () => {
    const node = kioskNode("r", { role: "row", text: "Night ferry", handle: "night ferry", path: "Ticket kiosk", pin: "screen", area: "Deck 4" });
    const seen = [view({ nodes: [node], context: { where: "Deck 4" } }), view({ nodes: [{ ...node, attributes: { handle: "tap" } }] })];
    for (const text of ["Night ferry", "the ticket kiosk", "this screen", "at Deck 4", "tap it"]) expect(holds(seen, text), text).toBe(false);
    // A secret and a ref are held whatever else is shown.
    expect(holds([view({ nodes: [{ ...node, secret: ["pin"] }] })], "this screen")).toBe(true);
    expect(holds([view({ nodes: [{ ...node, ref: "night ferry" }] })], "Night ferry")).toBe(true);
  });

  it("are the given views' alone, whatever another call or session showed or hid before", () => {
    const other = { settled: true, nodes: [kioskNode("ref-other", { role: "text", text: "desk-5521", handle: "other-handle" })] };
    environmentClientHeldValues(kioskEnvironment, [other]);
    expect(holds([view()], "on desk-5521")).toBe(true);
    for (const text of ["ref-other", "other-handle"]) expect(holds([view()], text)).toBe(false);
  });

  it("are found in a value nested however deep, and a name the prototype has is not a declared attribute", () => {
    let deep: unknown = { attributes: { handle: "deep-9" } };
    for (let depth = 0; depth < 50_000; depth += 1) deep = { inner: [deep] };
    expect(holds([deep], "see deep-9")).toBe(true);
    expect(holds([{ attributes: { constructor: "hidden-c" } }], "see hidden-c")).toBe(true);
  });
});
