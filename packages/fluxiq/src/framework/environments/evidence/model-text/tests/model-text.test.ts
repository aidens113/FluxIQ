// The projection of a model's request, on its own: which objects are Core's own
// node records, what is kept of each, and that nothing else of a request is
// read or changed.

import { defineEnvironment } from "@fluxiq/contracts/environment-nodes";
import { describe, expect, it } from "vitest";
import type { JsonObject, JsonValue } from "../../../../../core/index.ts";
import { kioskEnvironment } from "../../../tests/made-up-environment.ts";
import { environmentModelLens, environmentModelProjection, environmentProjectedValue } from "../index.ts";

const lens = environmentModelLens(kioskEnvironment);
const read = (value: unknown): JsonValue => environmentProjectedValue(lens, value as JsonValue);
const RECORD = { attributes: { handle: "hidden-handle", text: "Pay", role: "button", accountNo: "hidden-account" } };
const SHOWN = { attributes: { role: "button", text: "Pay" } };

describe("the kiosk's lens", () => {
  it("holds the attributes the model is shown in declared order, and none that refers to another node", () => {
    expect(lens.shown).toEqual(["role", "text", "value"]);
    const covering = defineEnvironment({ ...kioskEnvironment, attributes: { ...kioskEnvironment.attributes, coveredBy: { showToModel: true, modelFormat: "node" } } });
    expect(environmentModelLens(covering).shown).toEqual(["role", "text", "value"]);
  });
});

describe("a node record Core wrote", () => {
  it("keeps the attributes the model is shown, at any depth", () => {
    expect(JSON.stringify(read(RECORD))).toBe(JSON.stringify(SHOWN));
    expect(read({ steps: [{ parameters: { target: RECORD, list: [RECORD, "Pay"], amount: 18 } }] })).toEqual({ steps: [{ parameters: { target: SHOWN, list: [SHOWN, "Pay"], amount: 18 } }] });
  });

  it("is cut the same after one of Core's own screens has been through it", () => {
    expect(read({ attributes: { text: null, handle: { count: 2, items: ["hidden-handle"] } } })).toEqual({ attributes: { text: null } });
  });

  it("keeps a shown value as it is, one spelled like a record included", () => {
    const styled = defineEnvironment({ ...kioskEnvironment, attributes: { ...kioskEnvironment.attributes, look: { showToModel: true } } });
    const held = { attributes: { look: { attributes: "wide" } } };
    expect(environmentProjectedValue(environmentModelLens(styled), held)).toEqual(held);
  });

  it("that a row holds is cut where it stands, with the values kept beside it, and the rest of the cell stays", () => {
    expect(read({ item: { rowNode: RECORD, attributes: { text: ["Pay"], path: { deep: ["hidden-path"] } }, children: [{ rowNode: RECORD }], note: "kept" } }))
      .toEqual({ item: { rowNode: SHOWN, attributes: { text: ["Pay"] }, children: [{ rowNode: SHOWN }], note: "kept" } });
  });

  it("of a row's unshown columns says only that they are there", () => {
    expect(read({ title: "Ferry", not_shown: { attributes: { staffNote: "hidden-note", text: "Ferry" }, capturedOnly: true } })).toEqual({ title: "Ferry", not_shown: { capturedOnly: true } });
  });
});

describe("everything else of a request", () => {
  it("is as it was: text, numbers, keys, and objects of another shape that have a key of the same name", () => {
    const others = {
      "handle": "hidden-handle", "path": "screen/actions/pay", "text": `target=${JSON.stringify(RECORD)}`, "half": "{\"attributes\":{\"handle\":",
      "schema": { type: "object", properties: { attributes: { type: "object" }, handle: { type: "string" } } },
      "column": { title: "Deck", attributes: { deck: 3 } }, "list": { attributes: ["a"] }, "word": { attributes: "none" }, "captured": { attributes: {}, capturedOnly: false },
      "count": 128, "flag": true, "none": null
    };
    expect(JSON.stringify(read(others))).toBe(JSON.stringify(others));
  });

  it("keeps its keys' order, and a key an object's prototype has", () => {
    const given = JSON.parse("{\"b\":1,\"__proto__\":{\"attributes\":{\"handle\":\"h\",\"text\":\"Pay\"}},\"a\":2}") as JsonObject;
    expect(JSON.stringify(read(given))).toBe("{\"b\":1,\"__proto__\":{\"attributes\":{\"text\":\"Pay\"}},\"a\":2}");
  });

  it("is never changed in place", () => {
    const given = { target: RECORD };
    const before = JSON.stringify(given);
    environmentModelProjection(lens)(given);
    expect(JSON.stringify(given)).toBe(before);
  });
});
