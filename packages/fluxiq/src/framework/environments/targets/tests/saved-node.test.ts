// A saved target is an identity record exactly as Core writes it, and nothing
// else: the one recogniser replay, planned steps and model text all go through.

import { describe, expect, it } from "vitest";
import { environmentNodeIdentityRecord, environmentNodeRules } from "../../../../runtime/environment-nodes/index.ts";
import { kioskEnvironment, kioskNode } from "../../tests/made-up-environment.ts";
import { environmentSavedNode } from "../index.ts";

describe("environmentSavedNode", () => {
  it("reads back every record Core writes, attribute values of every kind included", () => {
    const node = kioskNode("r-pay", { role: "button", text: "Pay", handle: "pay", area: { x: 1, y: 2, width: 3, height: 4 }, tags: ["a", "b"], labels: { short: "Pay" }, enabled: true, order: 2 }, ["pay"]);
    const record = environmentNodeIdentityRecord(environmentNodeRules(kioskEnvironment), node);
    expect(environmentSavedNode(record)).toEqual(record);
    expect(environmentSavedNode(JSON.parse(JSON.stringify(record)))).toEqual(record);
  });

  it("is not any other shape: another key, another spelling, a flat map, an id, or a value of another kind", () => {
    const attributes = { text: "Pay", handle: "pay" };
    for (const value of [
      { attributes, version: 1 },
      { Attributes: attributes },
      attributes,
      "n4xik",
      { attributes: [attributes] },
      { attributes: { text: "Pay", handle: { inner: { deeper: "x" } } } },
      { attributes: { text: "Pay", mixed: { a: "x", b: 1 } } },
      { attributes: { text: "Pay", list: ["a", 1] } },
      { attributes: { text: "Pay", none: null } },
      { attributes: { count: Number.NaN } },
      { attributes: new Map([["text", "Pay"]]) }
    ]) expect(environmentSavedNode(value)).toBeUndefined();
  });
});
