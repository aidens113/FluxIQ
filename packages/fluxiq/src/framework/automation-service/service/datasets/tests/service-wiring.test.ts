// @fluxiq-test-group real-sql
// The run datasets collaborator as `AutomationStudioService` wires it (K4c), through a FluxNode run on the lending library
// (`../../fluxnode/tests/harness/fluxnode-harness.ts`): the record-batch hook the attempt binds, and what a real run through the service
// persists, read back through the service. Where this differs from the removed `runRuntimeSession` rows:
// - an exploration keeps every column its read found (user, 2026-11-20), so the stored exploration dataset holds the fields a
//   declared schema would have excluded; the columns the task declared are the answer dataset's, and it is that one (and the
//   result) that must never hold an excluded or unknown field;
// - two reads into one dataset and the processing at the run's end (`processEndedRunDatasets`) are asserted where they live:
//   `./run-datasets.test.ts` (lines for `processEndedRunDatasets`) and `../../answer-first/rows/tests/row-sink-real-store.test.ts`;
// - the capture-lineage read (a read that returns a capture reference) is `./source-reader.test.ts`'s: the lending library has no such read.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { JsonObject } from "../../../../../core/index.ts";
import { AutomationStudioService } from "../../../service.ts";
import type { AutomationStudioRecordBatch } from "../../../executor/index.ts";
import { complete, LOOK_TOOL, runNode, toolCall } from "../../answer-first/tests/fake-library.ts";
import { fluxNodeHarness } from "../../fluxnode/tests/harness/fluxnode-harness.ts";
import { FIND_LOANS, findLoansSpec } from "../../fluxnode/tests/library-lane.ts";

vi.setConfig({ testTimeout: 180_000 });

// Obviously synthetic: every assertion about these is where they must or must not travel.
const ROW = "synthetic-extracted-row-text";
const EXCLUDED = "synthetic-excluded-field-value";
const UNKNOWN = "synthetic-unknown-field-value";

const RECORD_OUTPUT: JsonObject = {
  datasetId: "listings", label: "Listings", recordsPath: "records", writeMode: "append",
  schema: { schemaVersion: "0.1", fields: [{ id: "title", label: "Title", valueType: "string", required: true }, { id: "price", label: "Price", valueType: "number" }, { id: "secret", label: "Secret", valueType: "string", handling: "exclude" }] }
};

type ObservedBatch = { projectId: string; runId: string; batch: AutomationStudioRecordBatch };

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

/** Wraps the field the attempt binds its hook from, so a row can tell that the batch reached the store through it and under which run. */
function observeBatches(service: AutomationStudioService, seen: ObservedBatch[]): void {
  const datasets = service.runDatasets;
  const handlerFor = datasets.recordBatchHandler.bind(datasets);
  (datasets as { recordBatchHandler: typeof handlerFor }).recordBatchHandler = (projectId, runId) => {
    const handler = handlerFor(projectId, runId);
    return async (batch) => {
      seen.push({ projectId, runId, batch });
      return await handler(batch);
    };
  };
}

/** One row carrying a price, an excluded field and an unknown key, and one holding only the required field. */
const withLoans = (library: { loans: unknown[] }): void => {
  library.loans.splice(0, library.loans.length,
    { title: ROW, due: "2030-01-01", price: 3, secret: EXCLUDED, extra: UNKNOWN },
    { title: `${ROW}-second`, due: "2030-01-02" });
};

const spec = () => findLoansSpec({ hasCheck: false, outputs: undefined, options: { judge: "off" } });
const read = () => runNode("find", FIND_LOANS, { title: "synthetic", recordOutput: RECORD_OUTPUT }, [], { add: true });

describe("the run datasets a FluxNode run's attempt wires", () => {
  it("binds no hook when there is no project storage to bind one to", async () => {
    const service = new AutomationStudioService();
    try { expect(service.runDatasets.available).toBe(false); } finally { await service.close(); }
  });

  it("stores the rows the run read, through the hook, under the run that captured them, and the answer keeps only the declared columns", async () => {
    const h = await fluxNodeHarness(cleanups);
    withLoans(h.library);
    const seen: ObservedBatch[] = [];
    observeBatches(h.service, seen);
    const run = await h.start({ spec: spec(), inputs: { title: "synthetic" } }, { taskProcessing: { process: { columns: ["title", "price"] } }, script: [read(), complete("Found.")] });
    const { result } = await run.end;
    expect(result.status).toBe("achieved");
    const projectId = result.projectId!;
    const dataset = result.datasets![0]!;
    expect(dataset).toMatchObject({ rowCount: 2 });
    const sessionRunId = dataset.runId!;

    // The hook fired through the options the attempt built for this run, under the run's own session.
    const stored = await h.sessionsOf(projectId);
    expect(stored.map((session) => session.runId)).toContain(sessionRunId);
    expect(seen.length).toBeGreaterThan(0);
    for (const entry of seen) expect(entry).toMatchObject({ projectId, runId: sessionRunId });
    const batch = seen.find((entry) => entry.batch.rows.length === 2)!.batch;
    expect(batch).toMatchObject({ invalidCount: 0, truncated: false, rows: [expect.objectContaining({ title: ROW }), expect.objectContaining({ title: `${ROW}-second` })] });

    // What the store holds for that read is what the hook was handed.
    const explored = await h.rowsOf(projectId, sessionRunId, batch.datasetId);
    expect(explored?.rows).toEqual(batch.rows);

    // The answer is the columns the task declared, and nothing the declaration left out.
    const answer = await h.rowsOf(projectId, sessionRunId, dataset.datasetId);
    expect(answer?.rows).toEqual([{ title: ROW, price: 3 }, { title: `${ROW}-second` }]);
    expect(answer?.schema.fields.map((field) => field.id)).toEqual(["title", "price"]);
    for (const held of [JSON.stringify(answer), JSON.stringify(result)]) {
      expect(held).not.toContain(EXCLUDED);
      expect(held).not.toContain(UNKNOWN);
    }
    await expect(h.datasetsOf(projectId, sessionRunId)).resolves.toEqual(expect.arrayContaining([expect.objectContaining({ datasetId: dataset.datasetId, recordCount: 2, invalidCount: 0, truncated: false })]));
  });

  it("keeps what a read stored when the program's Stop ends the run after it (a stopped run's rows are not lost)", async () => {
    const h = await fluxNodeHarness(cleanups);
    withLoans(h.library);
    let runId = "";
    const run = await h.start({ spec: spec(), inputs: { title: "synthetic" } }, {
      taskProcessing: { process: { columns: ["title", "price"] } },
      onStarted: (state) => { runId = state.runId; },
      script: [read(), () => {
        void h.fluxNodes.stop({ principal: "owner", policy: "FluxNodeRunner", via: "open_mode" }, runId, { reason: "The program is shutting down." });
        return toolCall("look", LOOK_TOOL, {});
      }]
    });
    const { result } = await run.end;
    expect(result.status).toBe("stopped");
    const projectId = await h.projectIdOf();
    const sessions = await h.sessionsOf(projectId);
    const stored = (await Promise.all(sessions.map(async (session) => (await h.datasetsOf(projectId, session.runId)).length))).reduce((sum, count) => sum + count, 0);
    expect(stored).toBeGreaterThan(0);
  });

  it("ends the run as it would have when the end-of-run processing fails, and nothing of the failure reaches the result", async () => {
    const h = await fluxNodeHarness(cleanups);
    withLoans(h.library);
    const failure = `${ROW}-processing-failure`;
    (h.service.runDatasets as { processRunDatasets: unknown }).processRunDatasets = async () => { throw new Error(failure); };
    const run = await h.start({ spec: spec(), inputs: { title: "synthetic" } }, { taskProcessing: { process: { columns: ["title", "price"] } }, script: [read(), complete("Found.")] });
    const { result, events } = await run.end;
    expect(result.status).toBe("achieved");
    expect(JSON.stringify({ result, events })).not.toContain(failure);
  });
});
