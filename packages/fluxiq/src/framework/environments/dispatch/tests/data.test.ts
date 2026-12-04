// What a dispatched read hands on: every row whole as Core holds it, with no
// secret and no ref, and what the read says of itself beside them.

import type { EnvironmentDataResult } from "@fluxiq/contracts/environment-nodes";
import { describe, expect, it } from "vitest";
import type { JsonObject, JsonValue } from "../../../../core/index.ts";
import { automationStudioRecordReadLeftOut, automationStudioRecordReadListKey, automationStudioRecordReadPlace } from "../../../../engine/automation/records/read/index.ts";
import { TICKET_NAME, ticketResult, ticketRow } from "../../data/tests/ticket-data.ts";
import { kioskContext } from "../../tests/kiosk-context.ts";
import { paymentScreen } from "../../tests/made-up-environment.ts";
import { environmentDeclaredConsequences, environmentStepMetadata } from "../index.ts";

async function read(data: unknown, outputId = "kiosk.read", parameters: JsonObject = {}) {
  const context = kioskContext();
  context.client.sendView(paymentScreen());
  context.client.answer = () => ({ status: "succeeded", payload: { data: data as JsonValue } });
  return await context.dispatch({ outputId, parameters });
}

describe("a dispatched read", () => {
  it("hands on every row whole, every column kept, with no secret value and no ref", async () => {
    const outcome = await read(ticketResult(10_000));
    const rows = outcome.payload.data as JsonObject[];
    expect(rows).toHaveLength(10_000);
    expect(rows).toEqual(outcome.read?.rows);
    // Where its record output saves them from, which Core's capture narrows: the same rows, and the whole ones stay for a repeat.
    expect(outcome.payload.records).toEqual(rows);
    expect(rows[9_999]).toMatchObject({ [TICKET_NAME]: "Harbour tour 9999", item: { rowNode: { attributes: { text: "Harbour tour 9999" } } }, not_shown: { attributes: { staff: "staff-note-9999", gate: "gate-mark-9999" } } });
    expect(JSON.stringify(outcome)).not.toMatch(/SECRET-|PIN-7F3Q|"r-\d/u);
  });

  it("says its own account, list and place where Core's record capture reads them", async () => {
    const conditions: NonNullable<EnvironmentDataResult["conditions"]> = { tested: [{ column: "price", keptValues: ["11"] }], leftOut: [{ row: ticketRow(70, { price: 44 }), failed: [0] }] };
    const { payload } = await read(ticketResult(3, { conditions }));
    expect(automationStudioRecordReadListKey(payload, ["data"])).toMatch(/^list:[0-9a-f]{16}$/u);
    expect(automationStudioRecordReadPlace(payload, ["data"])).toBe("part=2");
    expect(automationStudioRecordReadLeftOut({ parameters: {} }, payload, ["data"])).toMatchObject({ extraction: { recordCount: 3, itemsSeen: 4, rejectedSamples: [[{ [TICKET_NAME]: "Harbour tour 70", price: "44" }]] } });
    expect(JSON.stringify(payload.extraction)).not.toMatch(/staff|gate-mark|SECRET-/u);
  });

  it("withholds a text that repeats a secret, and leaves a hidden attribute's value in the row it was captured in", async () => {
    const rows = [ticketRow(0, { seats: "the code is SECRET-0" }), ticketRow(1, { seats: "pin PIN-7F3Q" }), ticketRow(2, { seats: "by screen/list/2" })];
    const { payload } = await read(ticketResult(0, { rows }));
    expect((payload.data as JsonObject[]).map((row) => row.seats)).toEqual([expect.stringContaining("(environment.value_withheld)"), expect.stringContaining("(environment.value_withheld)"), "by screen/list/2"]);
  });

  it("fails on data shaped as rows and not readable as them, and on rows streamed and not there to read back, handing on none", async () => {
    const malformed = await read({ ...ticketResult(2), coverage: {} });
    expect(malformed).toMatchObject({ status: "failed", payload: {}, error: "environment.data_malformed", failure: { code: "environment.data_malformed", retryable: false } });
    expect(JSON.stringify(malformed)).not.toMatch(/Harbour|staff/u);
    const { rows: _rows, ...without } = ticketResult(2);
    expect(await read({ ...without, recordsCapture: { version: 1, captureId: "c", datasetId: "d" } })).toMatchObject({ status: "failed", payload: {}, error: "environment.data_capture_unread" });
  });

  it("hands on data that is no rows, its nodes as row nodes and its text screened as any client text is", async () => {
    const node = { ref: "r-9", attributes: { role: "row", text: "Deck", path: "screen/deck" } };
    const { payload, read: rows } = await read({ total: 4, note: "it stands at screen/deck", best: node });
    expect(rows).toBeUndefined();
    expect(payload).toEqual({ data: { total: 4, note: "it stands at [withheld]", best: { rowNode: { attributes: { role: "row", text: "Deck", path: "screen/deck" } } } } });
  });
});

describe("a saved step's declared consequences", () => {
  it("are the ones it names, said to be unreadable where Core does not know every one of them, and not said where the step has none", () => {
    expect(environmentDeclaredConsequences(environmentStepMetadata(["send_or_publish"]))).toEqual(["send_or_publish"]);
    expect(environmentDeclaredConsequences(environmentStepMetadata([]))).toEqual([]);
    expect(environmentDeclaredConsequences(environmentStepMetadata(["anything"]))).toBe("unreadable");
    expect(environmentDeclaredConsequences(environmentStepMetadata(["send_or_publish", "anything"]))).toBe("unreadable");
    for (const environmentStep of [[], "send_or_publish", {}, { consequences: "send_or_publish" }]) expect(environmentDeclaredConsequences({ environmentStep })).toBe("unreadable");
    expect(environmentStepMetadata(undefined)).toBeUndefined();
    expect(environmentDeclaredConsequences({})).toBeUndefined();
    expect(environmentDeclaredConsequences(undefined)).toBeUndefined();
  });
});
