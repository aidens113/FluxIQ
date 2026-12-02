// The build trial of A8 towels `run-mvahlxuu-760d9e28`, replayed in its shape
// on a hardware store (t663): a candidate trial's judge is the build-test judge,
// sent a finished run's summary built from the trial's stored records
// (`service/candidate-trial/summary.ts`), so the stored cell values reach the
// verdict. Ten kept rows, one of them an organizer case with no unit price and
// a name that does not write "wood screws"; both judge calls answer yes without
// naming it. The yes is held, never taken and never a no, and the recheck it
// is asked again with names the row.
import type { AutomationStudioRecordSchema, AutomationStudioRunDatasetSummary } from "@fluxiq/contracts/automation";
import { describe, expect, it } from "vitest";
import { ORGANIZER, SCREW_PACKS } from "../../request-rows/tests/kept-rows-fixture.ts";
import { summarizeAutomationStudioRunResult } from "../../result-summary.ts";

const schema: AutomationStudioRecordSchema = { schemaVersion: "0.1", fields: ["name", "price", "unitPrice"].map((id) => ({ id, label: id, valueType: "string" })) };
const dataset: AutomationStudioRunDatasetSummary = { runId: "trial.1", datasetId: "screws", nodeIds: ["read"], schemaDigest: "digest", recordCount: 10, truncated: false, invalidCount: 0, updatedAt: 1 };

/** The trial's ten stored rows: nine packs with every column, and the organizer, ninth as in the run, with no unit price. */
const rows = [...SCREW_PACKS.slice(0, 8), ORGANIZER, SCREW_PACKS[8]!].map((name, index) => name === ORGANIZER
  ? { name, price: "$12.97" }
  : { name, price: `$${(6 + index).toFixed(2)}`, unitPrice: `$0.0${index + 1}/ct` });

const summary = summarizeAutomationStudioRunResult({ recordSets: [{ summary: dataset, schema, rows }], deniedEvidenceKeys: [] });

describe("a build trial's yes over a kept row unlike the rest", () => {
  it("reaches the judge with the stored values: all ten rows, the organizer without a unit price", () => {
    expect(summary.recordSets[0]!.sampleRows).toHaveLength(10);
    expect(summary.recordSets[0]!.sampleRows!.find((row) => row.name === ORGANIZER)).not.toHaveProperty("unitPrice");
  });
});
