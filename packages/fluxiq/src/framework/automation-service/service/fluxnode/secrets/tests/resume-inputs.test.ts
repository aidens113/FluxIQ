// A resumed run's withheld inputs given again (t1130): every input its record withheld something in, and no other, put
// back into what the record kept; never an input the run was not given.
import { describe, expect, it } from "vitest";
import type { JsonObject, JsonValue } from "../../../../../../core/index.ts";
import { fluxNodeFitsKept, fluxNodeInputsWithheld, fluxNodeResumeInputs } from "../index.ts";

const KEPT = { note: "moving house", code: "[withheld]" };

describe("fluxNodeInputsWithheld", () => {
  it("names each input a value was withheld in, however deep, and whatever the input", () => {
    expect(fluxNodeInputsWithheld(KEPT)).toEqual(["code"]);
    expect(fluxNodeInputsWithheld({ note: "my code is [withheld], keep it", rows: [{ user: "ann", password: "[withheld]" }], keyed: { "[withheld]": 1 }, count: 2, none: null })).toEqual(["note", "rows", "keyed"]);
    expect(fluxNodeInputsWithheld({ note: "x" })).toEqual([]);
  });
});

describe("fluxNodeResumeInputs", () => {
  it("puts each withheld input back, and leaves the rest as kept", () => {
    expect(fluxNodeResumeInputs(KEPT, { code: "card-code-5521" })).toEqual({ inputs: { note: "moving house", code: "card-code-5521" } });
    expect(KEPT.code).toBe("[withheld]");
  });

  it("names every withheld input still missing, and every name the run does not need", () => {
    expect(fluxNodeResumeInputs(KEPT, {})).toEqual({ issues: [expect.objectContaining({ path: "/secretInputs/code", code: "resume.secret_input_missing" })] });
    expect(fluxNodeResumeInputs(KEPT, { code: "card-code-5521", pin: "1234", note: "x" })).toEqual({ issues: [
      expect.objectContaining({ path: "/secretInputs/pin", code: "resume.secret_input_unknown" }),
      expect.objectContaining({ path: "/secretInputs/note", code: "resume.secret_input_unknown" })
    ] });
  });

  it("takes each input only as it was, but for its secret values", () => {
    const kept = { note: "use [withheld] at [withheld] desk", rows: [{ user: "ann", password: "[withheld]", tries: 2, "[withheld]": true }] };
    const rows = (over: JsonObject = {}): JsonObject[] => [{ user: "ann", password: "new-secret", tries: 2, "some name": true, ...over }];
    const fits = (note: JsonValue, given: JsonValue) => "inputs" in fluxNodeResumeInputs(kept, { note, rows: given });
    expect(fits("use abcd at efgh desk", rows())).toBe(true);
    expect(fluxNodeFitsKept("a [withheld] b", "a  b")).toBe(true);
    for (const note of ["use abcd", "use abcd at efgh desks", 4, null, ["use abcd at efgh desk"], "use at desk"]) expect(fits(note, rows()), String(note)).toBe(false);
    for (const given of [[], [...rows(), ...rows()], rows({ user: "bob" }), rows({ tries: 3 }), rows({ password: 12 }), rows({ user: null }),{}, "rows"]) expect(fits("use abcd at efgh desk", given), JSON.stringify(given)).toBe(false);
    expect(fluxNodeFitsKept({ user: "ann" }, { user: "ann", extra: 1 })).toBe(false);
    expect(fluxNodeResumeInputs(kept, { note: "use other", rows: rows() })).toEqual({ issues: [expect.objectContaining({ path: "/secretInputs/note", code: "resume.secret_input_changed" })] });
  });

  it("tells no value it was given", () => {
    expect(JSON.stringify(fluxNodeResumeInputs({ code: "[withheld]", pin: "[withheld]" }, { code: "card-code-5521", other: "other-value-77" }))).not.toMatch(/5521|value-77/u);
  });

  it("takes nothing when nothing was withheld", () => {
    expect(fluxNodeResumeInputs({ note: "x" }, {})).toEqual({ inputs: { note: "x" } });
  });
});
