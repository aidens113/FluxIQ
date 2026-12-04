// A saved Flow's steps bound to columns of a read, and the dataset its read
// fills, over later reads whose columns came in another order, with more of
// them, and with some missing: a step and a dataset get the value of the column
// they were saved on, or nothing. Core's own engine over a made-up kiosk.

import type { EnvironmentDataResult, EnvironmentNode } from "@fluxiq/contracts/environment-nodes";
import { describe, expect, it } from "vitest";
import type { JsonObject, JsonValue } from "../../../../core/index.ts";
import { runAutomationStudioGraph } from "../../../../engine/automation/index.ts";
import type { AutomationStudioRecordBatch } from "../../../../engine/automation/contracts.ts";
import { IoRegistry } from "../../../../io/index.ts";
import { RuntimeService } from "../../../../runtime/index.ts";
import { environmentNodeIdentityRecord } from "../../../../runtime/environment-nodes/index.ts";
import { createRuntimePolicyEffectDispatcher } from "../../../automation-service/index.ts";
import { environmentRuntimeAdapter } from "../../adapter/index.ts";
import { environmentColumnId, environmentRecordOutput, readEnvironmentData } from "../../data/index.ts";
import { environmentDomainIo } from "../../domain/index.ts";
import { ticketKiosk, ticketKioskContext } from "../../targets/tests/ticket-kiosk.ts";
import { environmentNodeRuntime } from "../index.ts";

const [NAME, SEAT, DOLLARS, EUROS, OPEN, CLOSE] = ["名前", "席", "Price ($)", "Price (€)", "開く", "閉じる"] as const;
const SAVED = [NAME, SEAT, DOLLARS, EUROS, OPEN, CLOSE];
const LATER: [how: string, columns: string[]][] = [
  ["in the same order", SAVED],
  ["reordered", [CLOSE, EUROS, OPEN, SEAT, DOLLARS, NAME]],
  ["with columns more, before and between", ["備考", "Price (£)", CLOSE, OPEN, "閉", EUROS, DOLLARS, SEAT, NAME]]
];
const id = environmentColumnId;
const edge = (at: string, sourceNodeId: string, sourcePortId: string, targetNodeId: string, targetPortId = "in") => ({ id: at, sourceNodeId, sourcePortId, targetNodeId, targetPortId });

/** One control of one ticket: each opens or closes it, and its words say which. */
const control = (key: string, row: number): EnvironmentNode => ({ ref: `r-${key}-${row}`, attributes: { role: "button", text: `${key} ${row}`, handle: `h-${key}-${row}`, path: `screen/${key}/${row}` }, actions: ["tap", "type"] });
const isNode = (key: string): boolean => ["開く", "閉じる", "閉"].includes(key);
const result = (columns: readonly string[]): EnvironmentDataResult => ({
  columns: columns.map((key) => ({ key, ...(isNode(key) ? { node: true as const } : {}) })),
  rows: [0, 1].map((row) => Object.fromEntries(columns.map((key): [string, JsonValue] => [key, isNode(key) ? (control(key, row) as unknown as JsonValue) : `${key} of ${row}`]))),
  coverage: { complete: true }
});

function kiosk(columns: readonly string[]) {
  const context = ticketKioskContext();
  context.client.sendView({ settled: true, nodes: [OPEN, CLOSE, "閉"].flatMap((key) => [control(key, 0), control(key, 1)]) });
  context.client.answer = (command) => (command.actionType === "kiosk.read" ? { status: "succeeded", payload: { data: result(columns) as unknown as JsonValue } } : { status: "succeeded" });
  const nodes = environmentNodeRuntime(ticketKiosk, context.rules, context.names);
  const io = new IoRegistry();
  io.register(environmentDomainIo({ environment: ticketKiosk, rules: context.rules, names: context.names, store: context.store, dispatch: context.dispatch }));
  const service = new RuntimeService();
  service.registerAdapter(environmentRuntimeAdapter(ticketKiosk, context.names, context.dispatch));
  const batches: AutomationStudioRecordBatch[] = [];
  const run = async (read: JsonObject, act?: { definitionId: string; parameterValues: JsonObject }) => await runAutomationStudioGraph(
    {
      flowId: "flow.saved", ownerId: "flow.saved",
      nodes: [{ id: "start", definitionId: "builtin.control.start" }, { id: "read", definitionId: "kiosk.read", parameterValues: read }, ...(act ? [{ id: "each", definitionId: "builtin.control.for-each" }, { id: "act", ...act }] : []), { id: "end", definitionId: "builtin.control.end" }],
      edges: act
        ? [edge("1", "start", "success", "read"), edge("2", "read", "success", "each"), edge("3", "read", "rows", "each", "items"), edge("4", "each", "body", "act"), edge("5", "act", "success", "each"), edge("6", "each", "done", "end")]
        : [edge("1", "start", "success", "read"), edge("2", "read", "success", "end")]
    },
    {
      inputs: {}, effectDispatcher: createRuntimePolicyEffectDispatcher(io, "kiosk", service),
      nativeNodeExecutor: async ({ node, inputs, signal, hostContext }) => await nodes.execute(node, inputs, signal, hostContext),
      onRecordBatch: async (batch) => {
        batches.push(batch);
        return { runId: "run.read", datasetId: batch.datasetId, nodeIds: [batch.nodeId], schemaDigest: "sha256:kiosk", recordCount: batch.rows.length, truncated: false, invalidCount: batch.invalidCount, updatedAt: 1 };
      }
    }
  );
  return { run, batches, context, sent: (action: string) => context.client.commands.filter((command) => command.actionType === `kiosk.${action}`) };
}

const tapBound = (column: string) => ({ definitionId: "kiosk.tap", parameterValues: { target: { $state: { path: `item.${id(column)}` } } } });

describe("a step bound to a column of the row it repeats on", () => {
  it.each(LATER)("acts on that column's own node, and types that column's own value, with the columns %s", async (_how, columns) => {
    for (const column of [OPEN, CLOSE]) {
      const { run, sent } = kiosk(columns);
      expect((await run({}, tapBound(column))).status).toBe("succeeded");
      expect(sent("tap").map((command) => command.target?.ref)).toEqual([`r-${column}-0`, `r-${column}-1`]);
    }
    for (const column of [EUROS, SEAT]) {
      const { run, sent, context } = kiosk(columns);
      const field = environmentNodeIdentityRecord(context.rules, control(OPEN, 0)) as unknown as JsonObject;
      expect((await run({}, { definitionId: "kiosk.type", parameterValues: { target: field, text: { $state: { path: `item.${id(column)}` } } } })).status).toBe("succeeded");
      expect(sent("type").map((command) => command.parameters?.text)).toEqual([`${column} of 0`, `${column} of 1`]);
    }
  });

  it("never acts on another column's node nor types another's value where its own did not come", async () => {
    const without = [NAME, DOLLARS, OPEN];
    const tapped = kiosk(without);
    expect((await tapped.run({}, tapBound(CLOSE))).status).not.toBe("succeeded");
    expect(tapped.sent("tap")).toEqual([]);
    const typed = kiosk(without);
    const field = environmentNodeIdentityRecord(typed.context.rules, control(OPEN, 0)) as unknown as JsonObject;
    await typed.run({}, { definitionId: "kiosk.type", parameterValues: { target: field, text: { $state: { path: `item.${id(EUROS)}` } } } });
    expect(JSON.stringify(typed.sent("type"))).not.toMatch(/ of \d/u);
  });
});

describe("the dataset a saved read fills", () => {
  const { rules } = ticketKioskContext();
  const first = readEnvironmentData(ticketKiosk, rules, result(SAVED) as unknown as JsonValue);
  if (first.status !== "rows") throw new Error("no rows");
  const recordOutput = environmentRecordOutput("kiosk.read", first.data) as unknown as JsonObject;
  const row = (at: number, columns: readonly string[]) => Object.fromEntries(columns.map((key) => [id(key), `${key} of ${at}`]));

  it.each(LATER)("holds each column's own values under it, with the columns %s", async (_how, columns) => {
    const { run, batches } = kiosk(columns);
    expect((await run({ recordOutput })).status).toBe("succeeded");
    expect(batches).toMatchObject([{ invalidCount: 0 }]);
    expect(batches[0]!.rows).toEqual([0, 1].map((at) => row(at, [NAME, SEAT, DOLLARS, EUROS])));
  });

  it("holds nothing under a column that did not come", async () => {
    const { run, batches } = kiosk([DOLLARS, NAME, OPEN]);
    expect((await run({ recordOutput })).status).toBe("succeeded");
    for (const [at, saved] of batches[0]!.rows.entries()) {
      expect(Object.fromEntries(Object.entries(saved).filter(([, value]) => value !== null && value !== undefined))).toEqual(row(at, [NAME, DOLLARS]));
    }
  });
});
