// What the result path takes of an environment's read, held to the readers that
// take it: the capture, the rows a run keeps, the schema, what the conditions
// left out, the list and place, and the draft statement.

import { environmentHeldValues, type EnvironmentDataResult } from "@fluxiq/contracts/environment-nodes";
import { describe, expect, it } from "vitest";
import type { JsonObject, JsonValue } from "../../../../../core/index.ts";
import { automationStudioDatasetCaptureData, readAutomationStudioDatasetCaptureRecords } from "../../../../../engine/automation/records/source/index.ts";
import { automationStudioLlmKeptRows } from "../../../../../runtime/llm/kept-rows/index.ts";
import { automationStudioLlmEvidenceParseToolExecutionResult, type AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../../runtime/llm/index.ts";
import { automationStudioAnswerFirstResultReadOfCall } from "../../../../automation-service/service/answer-first/result-feed/index.ts";
import { automationStudioAnswerFirstBatchLeftOut, automationStudioAnswerFirstReadEvidenceOf, automationStudioAnswerFirstRowSink } from "../../../../automation-service/service/answer-first/rows/index.ts";
import { extractionSummaryFromOutputs } from "../../../../automation-service/service/summaries/index.ts";
import { kioskEnvironment } from "../../../tests/made-up-environment.ts";
import { attachEnvironmentDataCapture, environmentDataAnswer, environmentExtractionAccount, environmentRecordSchema, EnvironmentRunData, keepEnvironmentDataCapture, writeEnvironmentDataCapture } from "../../index.ts";
import { memoryCaptures } from "../../tests/memory-captures.ts";
import { SCOPE, TICKET_NAME, ticketData, ticketResult, ticketRow } from "../../tests/ticket-data.ts";

const NONE = environmentHeldValues([]);
const NAMES = { datasetId: "dataset.1", sourceKey: "call.1", schemaKey: "kiosk.read" };
const WHERE: JsonValue[] = [{ field: "price", op: "below", value: 20 }, { field: "seats", op: "present" }];
const CALL = { callId: "call.1", toolId: "core.run_node", value: { node: "kiosk.read", parameters: { where: WHERE, fields: { price: "price" } } } };
const CONDITIONS: NonNullable<EnvironmentDataResult["conditions"]> = {
  tested: [{ column: "price", keptValues: ["11"] }, { column: "seats" }],
  leftOut: [
    { row: ticketRow(70, { price: 44 }), failed: [0], position: { part: 1, item: 3 }, marks: [{ kind: "outside", said: "Join the club", entity: "Harbour club" }] },
    { row: ticketRow(71, { price: 45, seats: null }), failed: [0, 1] },
    { row: ticketRow(72, { seats: null }), failed: [1] }
  ]
};

async function answered(result: EnvironmentDataResult) {
  const data = ticketData(result);
  const captures = memoryCaptures();
  const capture = await writeEnvironmentDataCapture(captures.writer, data, NAMES);
  const said = environmentDataAnswer({ environment: kioskEnvironment, data, held: NONE, runData: new EnvironmentRunData(), scope: SCOPE });
  const raw: AutomationStudioLlmEvidenceToolExecutionResult = {
    kind: "llm_evidence_tool_execution",
    evidence: { view: "", settled: true, ...said.evidence },
    effectApplied: false,
    resultCode: "kiosk.read.done",
    ...(said.recordSchema === undefined ? {} : { recordSchema: said.recordSchema }),
    draft: { actionId: "kiosk.read", input: CALL.value, effect: "observe", proposes: true, ...said.draft }
  };
  const answer = attachEnvironmentDataCapture(raw, capture, data);
  return { data, captures, capture, said, answer };
}

describe("the capture", () => {
  it("holds ten thousand rows whole, read back by Core's verified reader", async () => {
    const { data, captures, capture } = await answered(ticketResult(10_000));
    const back = await readAutomationStudioDatasetCaptureRecords({ reader: captures.reader, recordsCapture: capture.recordsCapture, datasetCaptures: capture.datasetCaptures });
    expect(back.records).toEqual(data.rows);
    expect(back.sourceState).toBe("complete");
    expect(JSON.stringify(captures.chunks.map((chunk) => Buffer.from(chunk.bytesBase64, "base64").toString("utf8")))).not.toMatch(/SECRET-|PIN-7F3Q/u);
  });

  it("splits a record larger than one part and loses none of it", async () => {
    const { data, captures, capture } = await answered(ticketResult(1, { rows: [ticketRow(0, { seats: "é".repeat(100_000) })] }));
    expect(captures.chunks.length).toBeGreaterThan(2);
    expect((await readAutomationStudioDatasetCaptureRecords({ reader: captures.reader, recordsCapture: capture.recordsCapture, datasetCaptures: capture.datasetCaptures })).records).toEqual(data.rows);
  });

  it("says a read the client calls incomplete is, and never reports one that could not be written", async () => {
    const { answer } = await answered(ticketResult(2, { coverage: { complete: false, reason: "still_loading" } }));
    expect(answer.outputs).toMatchObject({ sourceState: "incomplete", datasetCaptures: [{ state: "incomplete", issues: ["still_loading"] }] });
    const broken = memoryCaptures({ failAtSequence: 1 });
    await expect(writeEnvironmentDataCapture(broken.writer, ticketData(ticketResult(3)), NAMES)).rejects.toThrow("capture.storage_failed");
    expect(broken.failed).toEqual(["environment.capture_interrupted"]);
  });

  it("lets its writer go, whether the rows were written or not", async () => {
    for (const captures of [memoryCaptures(), memoryCaptures({ failAtSequence: 0 })]) {
      const opened: JsonObject[] = [];
      let closed = 0;
      const ports = {
        open: async (scope: { projectId: string; sessionId: string }) => {
          opened.push(scope);
          return { writer: captures.writer, close: async () => { closed += 1; } };
        }
      };
      const kept = await keepEnvironmentDataCapture(ports, { projectId: "project.1", sessionId: "session.1" }, ticketData(ticketResult(2)), NAMES).catch((error: Error) => error.message);
      expect(opened).toEqual([{ projectId: "project.1", sessionId: "session.1" }]);
      expect(closed).toBe(1);
      expect(kept).toEqual(captures.failed.length > 0 ? "capture.storage_failed" : expect.objectContaining({ sourceState: "complete" }));
    }
  });

  it("travels on the answer privately: every row to Core, none to JSON", async () => {
    const { data, answer } = await answered(ticketResult(10_000));
    const read = automationStudioLlmEvidenceParseToolExecutionResult(answer, "mutate");
    expect(read).toBeDefined();
    expect(automationStudioDatasetCaptureData.of(read)?.records).toHaveLength(10_000);
    expect(automationStudioLlmKeptRows(read!, undefined)).toEqual(data.rows);
    expect(JSON.stringify(read!.outputs)).not.toContain("Harbour tour");
  });
});

describe("the rows a run keeps", () => {
  it("are all of them, with every column the model is shown and no other, and none refused", async () => {
    const { answer } = await answered(ticketResult(10_000));
    const stored: JsonObject[] = [];
    const sink = automationStudioAnswerFirstRowSink({ runId: "run.1", onRecordBatch: async (batch) => {
      stored.push(...batch.rows);
      return { runId: "run.1", datasetId: batch.datasetId, nodeIds: [batch.nodeId], schemaDigest: "digest", recordCount: batch.rows.length, truncated: batch.truncated, invalidCount: batch.invalidCount, updatedAt: 1 };
    } });
    const kept = await sink.fromCall(CALL, automationStudioLlmEvidenceParseToolExecutionResult(answer, "mutate") as unknown as AutomationStudioLlmEvidenceToolExecutionResult);
    expect(kept).toMatchObject({ invalidCount: 0, truncated: false });
    expect(stored).toHaveLength(10_000);
    expect(stored[1]).toEqual({ [TICKET_NAME]: "Harbour tour 1", price: 11, seats: "1 left" });
  });

  it("have a schema made of their values: a declared type only where every value has it", () => {
    const columns: EnvironmentDataResult["columns"] = [{ key: "a", valueType: "number" }, { key: "b", valueType: "url" }, { key: "c", valueType: "url" }, { key: "d" }, { key: "e", valueType: "datetime" }, { key: "f", node: true }];
    const rows = [{ a: "12 each", b: "https://a.example/", c: "x", d: 1, f: { attributes: { text: "t" } } }, { a: "free", b: "https://b.example/", c: "https://c.example/", d: "one", e: null, f: { attributes: { text: "u" } } }];
    const data = ticketData(ticketResult(0, { columns, rows, asked: [] }));
    expect(environmentRecordSchema(data)?.fields.map((field) => [field.id, field.valueType])).toEqual([["a", "string"], ["b", "url"], ["c", "string"], ["d", "json"], ["e", "datetime"]]);
    expect(environmentRecordSchema(data, { items: true })?.fields.at(-1)).toMatchObject({ id: "f", valueType: "json" });
    expect(environmentRecordSchema(ticketData(ticketResult(1)))).toMatchObject({ primaryKey: [TICKET_NAME], fields: [{ id: TICKET_NAME, label: "Ticket name" }, { id: "price", valueType: "number", semanticType: "currency" }, { id: "seats" }] });
  });

  it("have no schema when no column is shown, and a refused one when there are more than a record holds", () => {
    expect(environmentRecordSchema(ticketData(ticketResult(1, { columns: [{ key: "staff", hidden: true }], rows: [{ staff: "x" }], asked: [] })))).toBeUndefined();
    const many = Array.from({ length: 201 }, (_, index) => ({ key: `c${index}` }));
    expect(environmentRecordSchema(ticketData(ticketResult(0, { columns: many, rows: [], asked: [] })))).toBeNull();
  });
});

describe("what the read says of itself", () => {
  it("reaches the result feed: the list, its place, and what its conditions left out, in the call's own words", async () => {
    const { answer, said } = await answered(ticketResult(3, { conditions: CONDITIONS }));
    expect(automationStudioAnswerFirstReadEvidenceOf(CALL, answer, undefined).leftOut).toEqual({
      where: WHERE,
      columns: { price: "price" },
      found: [["44"]],
      sets: [
        { kind: "alone", conditions: [0], rows: [{ [TICKET_NAME]: "Harbour tour 70", price: "44" }] },
        { kind: "alone", conditions: [1], rows: [{ [TICKET_NAME]: "Harbour tour 72", seats: "" }] },
        { kind: "together", conditions: [0, 1], rows: [{ [TICKET_NAME]: "Harbour tour 71" }] }
      ]
    });
    const read = automationStudioAnswerFirstResultReadOfCall(CALL, answer, [], undefined);
    expect(read.place).toBe("part=2");
    expect(read.version).toMatchObject({ conditions: WHERE, listKey: said.evidence.listKey });
    expect(read.sourceCapture).toMatchObject({ sourceState: "complete" });
  });

  it("is the same list every time, by an opaque code the draft may carry", async () => {
    const first = await answered(ticketResult(3, { conditions: CONDITIONS }));
    const again = await answered(ticketResult(1));
    const other = await answered(ticketResult(1, { list: { key: "another" } }));
    expect(first.said.draft.reads).toMatch(/^list:[0-9a-f]{16}$/u);
    expect(first.said.draft.reads).toBe(first.said.evidence.listKey);
    expect(again.said.draft.reads).toBe(first.said.draft.reads);
    expect(other.said.draft.reads).not.toBe(first.said.draft.reads);
    const parsed = automationStudioLlmEvidenceParseToolExecutionResult(first.answer, "mutate");
    expect(parsed?.draft).toMatchObject({ reads: first.said.draft.reads, conditions: [{ kept: 4, rejected: 2, keptValues: ["11"] }, { kept: 4, rejected: 2, keptValues: [] }] });
  });

  it("is the account a saved Flow's own run keeps, whole, as Core's summary and the judge of its batch read it", () => {
    const leftOut = Array.from({ length: 3_000 }, (_, index) => ({ row: ticketRow(index, { price: 50 + index }), failed: [0] }));
    const data = ticketData(ticketResult(3, { conditions: { ...CONDITIONS, leftOut: [...CONDITIONS.leftOut, ...leftOut] } }));
    const extraction = environmentExtractionAccount(kioskEnvironment, data, NONE);
    expect(JSON.stringify(extraction)).not.toMatch(/staff|SECRET-|gate-mark|screen\/list/u);
    expect(extractionSummaryFromOutputs({ result: { extraction } })).toMatchObject({
      recordCount: 3,
      itemsSeen: 3_006,
      truncated: false,
      fieldNames: [TICKET_NAME, "price", "seats"],
      missingFields: [],
      listContinues: { kind: "unknown", evidence: "unknown" },
      conditions: { applied: 3_006, kept: 3, rejected: [3_002, 2], alone: [3_001, 1], unfiltered: false }
    });
    const batch = automationStudioAnswerFirstBatchLeftOut({ extraction, parameters: CALL.value.parameters });
    expect(batch?.sets.map((set) => [set.kind, set.conditions, set.rows.length])).toEqual([["alone", [0], 3_001], ["alone", [1], 1], ["together", [0, 1], 1]]);
  });
});
