// The rows a read hands on where Core's result path and its repeat look for
// them, with and without somewhere to capture them, and in no copy of the answer.

import { describe, expect, it } from "vitest";
import type { JsonObject } from "../../../../../core/index.ts";
import { memoryCaptures } from "../../../data/tests/memory-captures.ts";
import { TICKET_NAME, ticketResult } from "../../../data/tests/ticket-data.ts";
import { busyKiosk, busyScreen, done } from "./busy-kiosk.ts";

function reading(withCaptures: boolean) {
  const { writer, reader } = memoryCaptures();
  const captures = { available: () => true, reader: () => reader, open: async () => ({ writer, close: async () => undefined }) };
  const kiosk = busyKiosk(withCaptures ? { captures } : {});
  kiosk.client.sendView(busyScreen());
  kiosk.answers(() => done(undefined, ticketResult(50) as unknown as JsonObject));
  return kiosk;
}

describe("a read's rows as its node's outputs", () => {
  it.each([["captured", true], ["not captured", false]])("are whole, with each row's node, live and replayed, and in no copy of the answer: %s", async (_name, withCaptures) => {
    for (const answer of [await reading(withCaptures).run("kiosk.read", {}), await reading(withCaptures).replay("kiosk.read", {})]) {
      for (const port of ["rows", "records"]) {
        const rows = answer.outputs?.[port] as JsonObject[];
        expect(rows).toHaveLength(50);
        expect(rows[49]).toMatchObject({ [TICKET_NAME]: "Harbour tour 49", item: { rowNode: { attributes: { text: "Harbour tour 49" } } } });
      }
      expect(JSON.stringify(answer.outputs)).not.toContain("Harbour tour");
    }
  });

  it("never reach the client again: a replayed read is sent without the record output it was saved with", async () => {
    const kiosk = reading(false);
    const answer = await kiosk.run("kiosk.read", {});
    await kiosk.replay("kiosk.read", answer.draft!.ranWith!.parameters as JsonObject);
    expect(kiosk.client.commands.map(({ parameters }) => parameters)).toEqual([{}, {}]);
  });
});
