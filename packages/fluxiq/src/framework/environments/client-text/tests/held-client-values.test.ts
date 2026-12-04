import { environmentTextScreen, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { describe, expect, it } from "vitest";
import type { JsonObject } from "../../../../core/index.ts";
import { kioskEnvironment, kioskNode } from "../../tests/made-up-environment.ts";
import { environmentClientHeldValues, environmentGivenSecrets } from "../index.ts";

const holds = (seen: readonly unknown[], text: string, given: readonly unknown[] = []): boolean => environmentTextScreen(environmentClientHeldValues(seen, given), [text]).repeats(text);
const view = (over: Record<string, unknown> = {}) => ({ settled: true, nodes: [kioskNode("ref-7701", { role: "button", text: "Pay", handle: "desk-5521", pin: "4321", area: { x: 6400, y: 2, width: 3, height: 4 } }, ["pay"], { secret: ["pin"] })], ...over });

describe("the values a client's words are screened for", () => {
  it("are every secret, and no value an environment only does not show, and no ref", () => {
    expect(holds([view()], "code 4321")).toBe(true);
    for (const text of ["at ref-7701", "on desk-5521", "near 6400", "Pay", "nothing here"]) expect(holds([view()], text), text).toBe(false);
  });

  it("are every value of a node whose mark is unreadable, and the one a mark of one name names", () => {
    const marked = (secret: unknown) => [{ ...view(), nodes: [{ ...view().nodes[0], secret }] }];
    expect(holds(marked(true), "on desk-5521")).toBe(true);
    expect(holds(marked("pin"), "code 4321")).toBe(true);
    expect(holds(marked("pin"), "on desk-5521")).toBe(false);
  });

  it("are the given views' alone, whatever another call or session hid before", () => {
    environmentClientHeldValues([{ settled: true, nodes: [kioskNode("r", { pin: "other-5521" }, [], { secret: ["pin"] })] }]);
    expect(holds([view()], "other-5521")).toBe(false);
  });

  it("are found in a value nested however deep", () => {
    let deep: unknown = { attributes: { pin: "deep-9137" }, secret: ["pin"] };
    for (let depth = 0; depth < 50_000; depth += 1) deep = { inner: [deep] };
    expect(holds([deep], "see deep-9137")).toBe(true);
  });
});

describe("what a person gave as a secret input", () => {
  const screen: EnvironmentView = { settled: true, nodes: [{ ref: "r-group", attributes: { role: "group" }, children: [kioskNode("r-code", { role: "field", text: "Code" }, ["type"], { secret: ["value"] }), kioskNode("r-name", { role: "field", text: "Name" }, ["type"])] }] };
  const given = (parameters: JsonObject) => environmentGivenSecrets(kioskEnvironment.actions.type!, parameters, screen);

  it("is every value of a call on a target that marks a secret, and of no other call", () => {
    expect(given({ target: "r-code", text: "open-4417" })).toContain("open-4417");
    expect(given({ target: "r-name", text: "open-4417" })).toEqual([]);
    expect(holds([], "open-4417 was refused", given({ target: "r-code", text: "open-4417" }))).toBe(true);
  });
});
