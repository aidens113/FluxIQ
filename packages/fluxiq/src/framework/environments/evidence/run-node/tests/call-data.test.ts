// A read through core.run_node, end to end: the model is shown a preview with
// its counts, asks for more of the rows by range, and the rows themselves are
// captured whole for the result path and never shown.

import { describe, expect, it } from "vitest";
import type { JsonObject } from "../../../../../core/index.ts";
import { automationStudioDatasetCaptureData } from "../../../../../engine/automation/records/source/index.ts";
import { memoryCaptures } from "../../../data/tests/memory-captures.ts";
import { ticketResult } from "../../../data/tests/ticket-data.ts";
import { busyKiosk, busyScreen, done } from "./busy-kiosk.ts";

const ROWS = 5_000;

function reading(withCaptures: boolean) {
  const { writer, reader } = memoryCaptures();
  let open = 0;
  const captures = { available: () => true, reader: () => reader, open: async () => {
    open += 1;
    return { writer, close: async () => void (open -= 1) };
  } };
  const kiosk = busyKiosk(withCaptures ? { captures } : {});
  kiosk.client.sendView(busyScreen());
  kiosk.answers(() => done(undefined, ticketResult(ROWS) as unknown as JsonObject));
  return { kiosk, stillOpen: () => open };
}

describe("a read's rows", () => {
  it("are previewed with their counts, ranged by core.show_more, and captured whole", async () => {
    const { kiosk, stillOpen } = reading(true);
    const answer = await kiosk.run("kiosk.read", {});
    expect(answer).toMatchObject({ resultCode: "kiosk.read.done", effectApplied: true, draft: { effect: "observe", proposes: true, ranWith: { parameters: { recordOutput: { recordsPath: "records", writeMode: "append" } } } } });
    // The record output is the saved step's alone: the call the model is shown again has none.
    expect(answer.draft?.input).toEqual({ node: "kiosk.read", parameters: {}, consequences: [] });
    const shown = JSON.stringify(answer.evidence);
    expect(shown).toContain(String(ROWS));
    expect(shown).not.toMatch(/SECRET-|staff-note|gate-mark|PIN-7F3Q/u);
    expect(shown.length).toBeLessThan(120_000);
    expect(answer.recordSchema).toBeTruthy();
    expect(answer.draft?.reads).toBeTruthy();

    const captured = automationStudioDatasetCaptureData.of(answer);
    expect(captured?.records).toHaveLength(ROWS);
    expect(JSON.stringify(captured?.records[ROWS - 1])).toContain(`gate-mark-${ROWS - 1}`);
    expect(stillOpen()).toBe(0);

    const more = await kiosk.more({ run: "rows-1", startIndex: ROWS - 3, endIndexExclusive: ROWS });
    expect(more.resultCode).toBe("core.show_more.shown");
    expect(JSON.stringify(more.evidence)).toContain(`Harbour tour ${ROWS - 1}`);
    expect(JSON.stringify(more.evidence)).not.toMatch(/SECRET-|staff-note|gate-mark/u);
    expect((await kiosk.more({ run: "rows-9", startIndex: 0, endIndexExclusive: 1 })).resultCode).toBe("core.show_more.unknown_rows");
  });

  it("are saved under their labels as they were answered", async () => {
    const { kiosk } = reading(true);
    const columns = ticketResult(1).columns!.map((column) => (column.key === "seats" ? { ...column, label: "by heading" } : column));
    kiosk.answers(() => done(undefined, ticketResult(3, { columns }) as unknown as JsonObject));
    const answer = await kiosk.run("kiosk.read", {});
    expect((answer.draft!.ranWith!.parameters as JsonObject).recordOutput).toBeTruthy();
    expect(JSON.stringify(answer.recordSchema)).toContain("by heading");
  });

  it("are shown and ranged the same with nowhere to capture them", async () => {
    const { kiosk } = reading(false);
    const answer = await kiosk.run("kiosk.read", {});
    expect(answer.resultCode).toBe("kiosk.read.done");
    expect(automationStudioDatasetCaptureData.of(answer)).toBeUndefined();
    expect((await kiosk.more({ run: "rows-1", startIndex: 0, endIndexExclusive: 2 })).resultCode).toBe("core.show_more.shown");
  });

  it("are read the same by a replayed step, and go when the run's views do", async () => {
    const { kiosk } = reading(true);
    const answer = await kiosk.replay("kiosk.read", {});
    expect(answer.resultCode).toBe("core.replay.replayed");
    expect(automationStudioDatasetCaptureData.of(answer)?.records).toHaveLength(ROWS);
    kiosk.context.views.release({ projectId: "project.kiosk", flowId: "flow.kiosk" });
    expect((await kiosk.more({ run: "rows-1", startIndex: 0, endIndexExclusive: 2 })).resultCode).toBe("core.show_more.unknown_rows");
  });

  it("that cannot be read as rows fail the read, plainly", async () => {
    const { kiosk } = reading(false);
    kiosk.answers(() => done(undefined, { columns: [{ key: 7 }], rows: "none" } as unknown as JsonObject));
    expect(await kiosk.run("kiosk.read", {})).toMatchObject({ resultCode: "environment.data_malformed", effectApplied: false, evidence: { ok: false }, draft: { proposes: false } });
  });

  it("honors explicit recordOutput (datasetId + writeMode append) on scalar data actions without sending recordOutput to the client", async () => {
    const sentParams: JsonObject[] = [];
    const { kiosk } = reading(true);
    const prevExecute = kiosk.client.execute;
    kiosk.client.execute = async (sessionId, command) => {
      sentParams.push(command.parameters as JsonObject);
      return await prevExecute(sessionId, command);
    };
    const recordOutput = { datasetId: "mdn_reduce", writeMode: "append" };
    const answer = await kiosk.run("kiosk.read", { recordOutput });
    expect(answer.resultCode).toBe("kiosk.read.done");
    expect(sentParams).toEqual([{}]);
    expect(answer.draft?.input).toEqual({ node: "kiosk.read", parameters: { recordOutput }, consequences: [] });
    expect((answer.draft?.ranWith?.parameters as JsonObject).recordOutput).toMatchObject({
      datasetId: "mdn_reduce",
      writeMode: "append",
      recordsPath: "records"
    });
    expect(await kiosk.run("kiosk.read", { recordOutput: { datasetId: "", writeMode: "append" } })).toMatchObject({
      resultCode: "environment.invalid_params",
      effectApplied: false
    });
  });
});
