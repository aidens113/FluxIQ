import { describe, expect, it } from "vitest";
import type { JsonObject } from "../../../../../core/index.ts";
import { ticketKiosk } from "../../../targets/tests/ticket-kiosk.ts";
import { readEnvironmentNodeCall } from "../call-input.ts";

const compare = (parameters: JsonObject) => {
  const reading = readEnvironmentNodeCall("compare", "kiosk.compare", ticketKiosk.actions.compare!, { parameters });
  return reading.ok ? reading.call.params : reading;
};

describe("a node named in a call", () => {
  it("is its id, written bare or as a handle, at any depth", () => {
    const given = { columns: [{ name: "a", node: { handle: "n1" } }, { name: "b", node: "n2" }], next: { control: { handle: "n3" } } };
    expect(compare(given)).toEqual({ columns: [{ name: "a", node: "n1" }, { name: "b", node: "n2" }], next: { control: "n3" } });
    expect(given.next.control).toEqual({ handle: "n3" });
  });

  it("is left as written where it is anything else, or where no node belongs", () => {
    const given = { columns: [{ name: { handle: "n1" }, node: { handle: "n2", also: 1 } }], next: { handle: "n3" } };
    expect(compare(given)).toEqual(given);
  });
});
