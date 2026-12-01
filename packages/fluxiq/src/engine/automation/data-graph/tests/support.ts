import type { JsonObject } from "../../../../core/index.ts";
import { serializeAutomationStudioRecordJson, type AutomationStudioRecordSelection } from "@fluxiq/contracts/records";
import type { ResultDataGraphV1 } from "../../../../flows/executable/result-data-graph/index.ts";
import { automationStudioDatasetCaptureData, readAutomationStudioDatasetCaptureRecords } from "../../records/source/index.ts";
import { captureFixture } from "../../records/source/tests/fixtures.ts";

export const binding = { stepKey: "s1", outputId: "records" };
export const node = (id: string, definitionId: string, parameterValues: JsonObject = {}) => ({ id, definitionId, definitionVersion: "1.0.0", parameterValues });
export const edge = (id: string, sourceNodeId: string, sourcePortId: string, targetNodeId: string, targetPortId: string) => ({ id, sourceNodeId, sourcePortId, targetNodeId, targetPortId });

export function declaration(steps: JsonObject[] = []): ResultDataGraphV1 {
  const operations = steps.map(step => node(String(step.id), "builtin.data.result-step", { step }));
  const chain = [node("start", "builtin.control.start", { emitTimestamp: false }), node("source", "builtin.data.result-source", { source: "read" }), ...operations, node("end", "builtin.control.end")];
  const edges = chain.slice(0, -1).map((item, index) => edge("control" + index, item.id, index === 0 ? "next" : "success", chain[index + 1]!.id, "in"));
  for (let index = 0; index < operations.length; index += 1) edges.push(edge("data" + index, index ? operations[index - 1]!.id : "source", "records", operations[index]!.id, "records"));
  return { version: 1, graph: { flowId: "result", nodes: chain, edges }, sources: { read: binding }, output: { nodeId: operations.at(-1)?.id ?? "source", portId: "records" } };
}

export async function sealedRead(rows: JsonObject[], captureId = "capture.one", selection?: AutomationStudioRecordSelection) {
  const fixture = captureFixture(rows.map(row => serializeAutomationStudioRecordJson(row)));
  const ref = { ...fixture.ref, captureId };
  const receipt = { ...fixture.receipt, captureId };
  const data = await readAutomationStudioDatasetCaptureRecords({ recordsCapture: ref, datasetCaptures: [receipt], reader: { getReceipt: async id => id === captureId ? receipt : null, chunks: async function* () { for (const chunk of fixture.chunks) yield { ...chunk, captureId }; } } });
  const complete = selection === undefined ? data : { ...data, selection };
  return automationStudioDatasetCaptureData.attach({ recordsCapture: ref, datasetCaptures: [receipt], preview: { sampledCount: 0, totalCount: rows.length } }, complete, {}, "read");
}
