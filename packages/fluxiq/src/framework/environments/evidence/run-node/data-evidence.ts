import type { ClientGatewayActionResult } from "@fluxiq/contracts/client-gateway";
import { ENVIRONMENT_RECORD_OUTPUT_PARAMETER, type EnvironmentHeldValues } from "@fluxiq/contracts/environment-nodes";
import type { AutomationStudioDatasetCaptureReceipt, AutomationStudioDatasetCaptureRef, AutomationStudioRecordOutput } from "@fluxiq/contracts/records";
import type { JsonObject, JsonValue } from "../../../../core/index.ts";
import { readAutomationStudioDatasetCaptureRecords, type AutomationStudioDatasetCaptureDataValue } from "../../../../engine/automation/records/source/index.ts";
import type { AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../runtime/llm/index.ts";
import { attachEnvironmentDataCapture, environmentDataAnswer, environmentRecordOutput, readEnvironmentData, writeEnvironmentDataCapture, type EnvironmentDataReading, type EnvironmentReadData } from "../../data/index.ts";
import type { EnvironmentCallContext } from "../call-context.ts";
import type { EnvironmentNodeCallScope } from "./call-scope.ts";

/** A data answer read, with the capture its rows were streamed to, when they were. */
export type EnvironmentCallData = { reading: EnvironmentDataReading; streamed?: AutomationStudioDatasetCaptureDataValue };

/**
 * Reads what a data action answered. Rows the client streamed are read back
 * whole through the project's own captures, checked against their receipts;
 * with nowhere to read them they stay `capture_needed`, never an empty read.
 */
export async function readEnvironmentCallData(context: EnvironmentCallContext, input: { projectId: string; signal?: AbortSignal | undefined }, sessionId: string, answer: Pick<ClientGatewayActionResult, "payload">, data: JsonValue | undefined): Promise<EnvironmentCallData> {
  const { environment, rules, captures } = context;
  const reading = readEnvironmentData(environment, rules, data);
  const receipts = answer.payload?.datasetCaptures;
  if (reading.status !== "capture_needed" || captures?.available() !== true || !Array.isArray(receipts)) return { reading };
  const recordsCapture = (data as JsonObject).recordsCapture as unknown as AutomationStudioDatasetCaptureRef;
  const lease = await captures.open({ projectId: input.projectId, sessionId });
  try {
    const streamed = await readAutomationStudioDatasetCaptureRecords({ reader: lease.writer, recordsCapture, datasetCaptures: receipts as unknown as AutomationStudioDatasetCaptureReceipt[], signal: input.signal });
    return { reading: readEnvironmentData(environment, rules, data, streamed.records), streamed };
  } finally {
    await lease.close();
  }
}

/** What an answer says of its rows: the preview and read facts in its evidence, and the facts its step keeps. */
export type EnvironmentCallRows = {
  evidence: JsonObject;
  draft: ReturnType<typeof environmentDataAnswer>["draft"];
  /**
   * Puts on the answer the rows' column schema, the record output its step is
   * saved with, and the rows themselves, which no log or model packet holds: by
   * their capture, or, where there is nowhere to capture them, as the node's own
   * private output.
   */
  attach(answer: AutomationStudioLlmEvidenceToolExecutionResult): AutomationStudioLlmEvidenceToolExecutionResult;
};

/**
 * One read's rows as its answer carries them. Rows the client answered with are
 * first written, whole, to the project's captures, so the result path takes them
 * from there and never from what a model was shown.
 */
export async function environmentCallRows(context: EnvironmentCallContext, input: Pick<EnvironmentNodeCallScope, "projectId" | "flowId" | "callId">, sessionId: string, node: string, data: EnvironmentReadData, held: EnvironmentHeldValues, streamed?: AutomationStudioDatasetCaptureDataValue): Promise<EnvironmentCallRows> {
  const { environment, captures, views } = context;
  const answer = environmentDataAnswer({ environment, data, held, runData: views.rows, scope: { projectId: input.projectId, flowId: input.flowId } });
  let capture = streamed;
  if (capture === undefined && captures?.available() === true) {
    const lease = await captures.open({ projectId: input.projectId, sessionId });
    try {
      capture = await writeEnvironmentDataCapture(lease.writer, data, { datasetId: captureName(input.callId), sourceKey: captureName(data.list?.key ?? node), schemaKey: captureName(node) });
    } finally {
      await lease.close();
    }
  }
  return {
    evidence: answer.evidence,
    draft: answer.draft,
    attach: (given) => {
      const onto = { ...given, ...(answer.recordSchema === undefined ? {} : { recordSchema: answer.recordSchema }), ...draftedStep(given, environmentRecordOutput(node, data)) };
      return capture === undefined ? { ...onto, outputs: privateRows(data.rows) } : attachEnvironmentDataCapture(onto, capture, data);
    }
  };
}

/** The answer's step as it is drafted: with the record output in what it is saved with, never in the call a model is shown again. A replayed step is none. */
function draftedStep(answer: AutomationStudioLlmEvidenceToolExecutionResult, recordOutput: AutomationStudioRecordOutput | undefined): Partial<Pick<AutomationStudioLlmEvidenceToolExecutionResult, "draft">> {
  const { draft } = answer;
  const parameters = draft?.ranWith?.parameters;
  if (recordOutput === undefined || draft?.ranWith === undefined || typeof parameters !== "object" || parameters === null || Array.isArray(parameters)) return {};
  return { draft: { ...draft, ranWith: { ...draft.ranWith, parameters: { ...parameters, [ENVIRONMENT_RECORD_OUTPUT_PARAMETER]: recordOutput as unknown as JsonObject } } } };
}

/** A read's rows as its node's outputs, held where Core's result path and its repeat look for them and in no copy of the answer. */
function privateRows(rows: readonly JsonObject[]): JsonObject {
  const outputs: JsonObject = {};
  for (const name of ["rows", "records"]) Object.defineProperty(outputs, name, { value: [...rows], enumerable: false });
  return outputs;
}

/** A name a capture may be kept under. */
function captureName(name: string): string {
  return name.replace(/[^A-Za-z0-9._:-]/gu, "_");
}
