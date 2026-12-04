// A saved read writes its rows where its record output says, with no model:
// Core's engine, native node runtime and effect dispatchers over the kiosk.

import { describe, expect, it } from "vitest";
import { parseAutomationStudioRecordOutput } from "@fluxiq/contracts/records";
import type { JsonObject, JsonValue } from "../../../../core/index.ts";
import { runAutomationStudioGraph } from "../../../../engine/automation/index.ts";
import type { AutomationStudioRecordBatch } from "../../../../engine/automation/contracts.ts";
import { IoRegistry } from "../../../../io/index.ts";
import { RuntimeService } from "../../../../runtime/index.ts";
import { createIoPolicyEffectDispatcher, createRuntimePolicyEffectDispatcher } from "../../../automation-service/index.ts";
import { environmentRuntimeAdapter } from "../../adapter/index.ts";
import { environmentRecordOutput } from "../../data/index.ts";
import { TICKET_NAME, ticketData, ticketResult, ticketRow } from "../../data/tests/ticket-data.ts";
import { environmentDomainIo } from "../../domain/index.ts";
import { kioskContext } from "../../tests/kiosk-context.ts";
import { kioskEnvironment, paymentScreen } from "../../tests/made-up-environment.ts";
import { environmentNodeRuntime } from "../index.ts";

const EDGES = [["start", "read"], ["read", "end"]].map(([from, to], at) => ({ id: `${at}`, sourceNodeId: from!, sourcePortId: "success", targetNodeId: to!, targetPortId: "in" }));

async function savedRead(through: "io" | "runtime", data: unknown, parameterValues: JsonObject) {
  const context = kioskContext();
  context.client.sendView(paymentScreen());
  context.client.answer = () => ({ status: "succeeded", payload: { data: data as JsonValue } });
  const nodes = environmentNodeRuntime(kioskEnvironment, context.rules, context.names);
  const io = new IoRegistry();
  io.register(environmentDomainIo({ environment: kioskEnvironment, rules: context.rules, names: context.names, store: context.store, dispatch: context.dispatch }));
  const service = new RuntimeService();
  service.registerAdapter(environmentRuntimeAdapter(kioskEnvironment, context.names, context.dispatch));
  const batches: AutomationStudioRecordBatch[] = [];
  const trace = await runAutomationStudioGraph(
    { flowId: "flow.read", ownerId: "flow.read", nodes: [{ id: "start", definitionId: "builtin.control.start" }, { id: "read", definitionId: "kiosk.read", parameterValues }, { id: "end", definitionId: "builtin.control.end" }], edges: EDGES },
    {
      inputs: {}, effectDispatcher: through === "io" ? createIoPolicyEffectDispatcher(io, "kiosk") : createRuntimePolicyEffectDispatcher(io, "kiosk", service),
      nativeNodeExecutor: async ({ node, inputs, signal, hostContext }) => await nodes.execute(node, inputs, signal, hostContext),
      onRecordBatch: async (batch) => {
        batches.push(batch);
        return { runId: "run.read", datasetId: batch.datasetId, nodeIds: [batch.nodeId], schemaDigest: "sha256:kiosk", recordCount: batch.rows.length, truncated: false, invalidCount: batch.invalidCount, updatedAt: 1 };
      }
    }
  );
  return { trace, batches, sent: context.client.commands };
}

const savedOutput = (count = 3): JsonObject => environmentRecordOutput("kiosk.read", ticketData(ticketResult(count))) as unknown as JsonObject;

describe("a saved read's record output", () => {
  it.each(["io", "runtime"] as const)("saves every row, with what the read says of itself, and is never sent to the client (%s)", async (through) => {
    const { trace, batches, sent } = await savedRead(through, ticketResult(400), { recordOutput: savedOutput() });
    expect(trace.status).toBe("succeeded");
    expect(sent.map(({ parameters }) => parameters)).toEqual([{}]);
    expect(batches).toHaveLength(1);
    expect(batches[0]).toMatchObject({ invalidCount: 0, truncated: false, writeMode: "append", place: "part=2", listKey: expect.stringMatching(/^list:/u) });
    expect(batches[0]!.rows).toHaveLength(400);
    expect(batches[0]!.rows[399]).toEqual({ [TICKET_NAME]: "Harbour tour 399", price: 10, seats: "39 left" });
  });

  it("leaves the whole rows, with the node of each, at the port a repeat walks", async () => {
    const { trace } = await savedRead("runtime", ticketResult(2), { recordOutput: savedOutput() });
    const read = trace.attempts.find((attempt) => attempt.nodeId === "read")!;
    expect((read.outputs.rows as JsonObject[]).map((row) => (row.item as { rowNode: { attributes: JsonObject } }).rowNode.attributes.text)).toEqual(["Harbour tour 0", "Harbour tour 1"]);
    expect(JSON.stringify(trace)).not.toMatch(/SECRET-|PIN-7F3Q/u);
  });

  it("refuses no row of a later read for a value of another kind", async () => {
    const rows = [ticketRow(0), ticketRow(1, { price: "sold out" }), ticketRow(2, { price: true }), ticketRow(3, { price: { from: 4 } }), ticketRow(4, { seats: 12 })];
    const { batches } = await savedRead("runtime", ticketResult(0, { rows }), { recordOutput: savedOutput() });
    expect(batches[0]).toMatchObject({ invalidCount: 0 });
    expect(batches[0]!.rows.map((row) => row.price)).toEqual([10, "sold out", true, { from: 4 }, 14]);
    expect(batches[0]!.rows[4]!.seats).toBe("12");
  });

  it("fails a read that comes back with no rows to save, and one whose record output cannot be read", async () => {
    const other = await savedRead("runtime", { total: 4 }, { recordOutput: savedOutput() });
    expect(other.trace).toMatchObject({ status: "failed" });
    expect(other.batches).toEqual([]);
    const unreadable = await savedRead("runtime", ticketResult(2), { recordOutput: { datasetId: "tickets" } });
    expect(unreadable.trace).toMatchObject({ status: "failed" });
    expect(unreadable.batches).toEqual([]);
  });

  it("saves nothing where the step has none", async () => {
    expect(await savedRead("runtime", ticketResult(2), {})).toMatchObject({ trace: { status: "succeeded" }, batches: [] });
  });
});

describe("the record output a read is saved with", () => {
  it("is one Core reads, names one dataset for the parts of one list, and another for other columns or another list", () => {
    const of = (over: Parameters<typeof ticketResult>[1]) => environmentRecordOutput("kiosk.read", ticketData(ticketResult(3, over)))!;
    const first = of({});
    expect(parseAutomationStudioRecordOutput(first)).toMatchObject({ ok: true });
    expect(first.schema.fields.map(({ id, valueType, semanticType }) => [id, valueType, semanticType])).toEqual([[TICKET_NAME, "string", undefined], ["price", "json", "currency"], ["seats", "string", undefined]]);
    expect(of({ list: { key: "tickets-by-the-door", place: "part=3" } }).datasetId).toBe(first.datasetId);
    expect(of({ list: { key: "another-list" } }).datasetId).not.toBe(first.datasetId);
    expect(of({ columns: [{ key: "price" }] }).datasetId).not.toBe(first.datasetId);
    expect(JSON.stringify(first)).not.toMatch(/tickets-by-the-door|staff|code|gate/u);
  });

  it("is none for rows with no column to save", () => {
    expect(environmentRecordOutput("kiosk.read", ticketData(ticketResult(1, { columns: [{ key: "staff", hidden: true }], asked: [] })))).toBeUndefined();
  });
});
