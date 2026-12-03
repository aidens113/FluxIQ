// @fluxiq-test-group real-sql
// A domain's importer node, not only `builtin.policy.action`, can save the rows it returns: it declares a `records` output and
// a record output is given to it. This runs such a node ("Find loans" of the lending library, an importer node with a `records` output)
// through a FluxNode run and reads the stored dataset back, so the whole path -- the native result boundary, record capture and the
// run's dataset store -- is exercised. The output's IO dispatch (`policy.output.dispatch`) is not a door the library has; the node
// answers its rows itself, which is the importer-node path this file is about.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { JsonObject } from "../../../core/index.ts";
import { complete, runNode } from "../service/answer-first/tests/fake-library.ts";
import { fluxNodeHarness } from "../service/fluxnode/tests/harness/fluxnode-harness.ts";
import { FIND_LOANS, findLoansSpec } from "../service/fluxnode/tests/library-lane.ts";

vi.setConfig({ testTimeout: 180_000 });
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

const EXCLUDED = "synthetic-excluded-field-value";

const RECORD_OUTPUT: JsonObject = {
  datasetId: "products", label: "Products", recordsPath: "records", writeMode: "replace",
  schema: { schemaVersion: "0.1", fields: [{ id: "title", label: "Name", valueType: "string", required: true }, { id: "price", label: "Price", valueType: "number" }, { id: "internal", label: "Internal", valueType: "string", handling: "exclude" }] }
};

describe("an importer node that declares its records", () => {
  it("stores the rows its read returned as a run dataset, with the declared columns only", async () => {
    const h = await fluxNodeHarness(cleanups);
    // A variable, not a literal: a loan carries more than its title and due date, and the library's row type does not name them.
    const lamp = { title: "Lamp", due: "2030-01-01", price: 12, internal: EXCLUDED };
    h.library.loans.splice(0, h.library.loans.length, lamp, { title: "Small lamp", due: "2030-01-02" });
    const run = await h.start({ spec: findLoansSpec({ hasCheck: false, outputs: undefined, options: { judge: "off" } }), inputs: { title: "lamp" } }, {
      taskProcessing: { process: { columns: ["title", "price"] } },
      script: [runNode("extract", FIND_LOANS, { title: "lamp", recordOutput: RECORD_OUTPUT }, [], { add: true }), complete("Read every item.")]
    });
    const { result } = await run.end;
    expect(result.status).toBe("achieved");
    expect(result.outputs).toEqual({ records: [{ title: "Lamp", price: 12 }, { title: "Small lamp" }] });
    const projectId = result.projectId!;
    const dataset = result.datasets![0]!;
    const sessionRunId = dataset.runId!;
    const page = await h.rowsOf(projectId, sessionRunId, dataset.datasetId);
    expect(page?.rows).toEqual([{ title: "Lamp", price: 12 }, { title: "Small lamp" }]);
    expect(page?.schema.fields.map((field) => field.id)).toEqual(["title", "price"]);
    await expect(h.datasetsOf(projectId, sessionRunId)).resolves.toEqual(expect.arrayContaining([expect.objectContaining({ datasetId: dataset.datasetId, recordCount: 2, invalidCount: 0, truncated: false })]));
    for (const held of [JSON.stringify(page), JSON.stringify(result)]) expect(held).not.toContain(EXCLUDED);
  });
});
