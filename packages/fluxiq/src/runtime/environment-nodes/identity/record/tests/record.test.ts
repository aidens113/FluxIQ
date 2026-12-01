import { describe, expect, it } from "vitest";
import { KIOSK_RULES, kioskNode } from "../../tests/kiosk-rules.ts";
import { environmentNodeIdentityRecord, environmentNodeIdentityValue } from "../index.ts";

describe("environmentNodeIdentityRecord", () => {
  it("keeps every attribute the node sent, declared or not, and never the ref", () => {
    const node = kioskNode("client-ref-7", "button", "Pay", 3, { attributes: { handle: "pay", value: "ready", undeclared: "x", note: "aside" } });
    const record = environmentNodeIdentityRecord(KIOSK_RULES, node);
    expect(record).toEqual({
      attributes: {
        role: "button",
        text: "Pay",
        path: "panel/list/row[3]/button",
        area: { x: 20, y: 120, width: 100, height: 30 },
        handle: "pay",
        value: "ready",
        undeclared: "x",
        note: "aside"
      }
    });
    expect(JSON.stringify(record)).not.toContain("client-ref-7");
  });

  it("never records an attribute the node marks secret, and reads it as absent", () => {
    const node = kioskNode("r", "field", "Code", 1, { attributes: { value: "4921-secret", pin: "0000" }, secret: ["value", "pin"] });
    const record = environmentNodeIdentityRecord(KIOSK_RULES, node);
    expect(record.attributes).not.toHaveProperty("value");
    expect(record.attributes).not.toHaveProperty("pin");
    expect(JSON.stringify(record)).not.toMatch(/4921|0000/);
    expect(environmentNodeIdentityValue(node, "value")).toBeUndefined();
    expect(environmentNodeIdentityValue(node, "text")).toBe("Code");
  });

  it("copies list and pair values, so a later change to the node does not reach the record", () => {
    const node = kioskNode("r", "button", "Pay", 1, { attributes: { tags: ["primary"], traits: { kind: "submit" } } });
    const record = environmentNodeIdentityRecord(KIOSK_RULES, node);
    (node.attributes.tags as string[]).push("changed");
    expect(record.attributes.tags).toEqual(["primary"]);
  });
});
