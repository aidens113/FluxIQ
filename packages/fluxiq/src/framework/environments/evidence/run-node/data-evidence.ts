import { ENVIRONMENT_RECORD_OUTPUT_PARAMETER, type EnvironmentHeldValues } from "@fluxiq/contracts/environment-nodes";
import type { AutomationStudioRecordOutput } from "@fluxiq/contracts/records";
import type { JsonObject } from "../../../../core/index.ts";
import type { AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../runtime/llm/index.ts";
import { attachEnvironmentDataCapture, environmentCaptureName, environmentDataAnswer, environmentRecordOutput, keepEnvironmentDataCapture, type EnvironmentDataCapture, type EnvironmentReadData } from "../../data/index.ts";
import type { EnvironmentCallContext } from "../call-context.ts";
import type { EnvironmentNodeCallScope } from "./call-scope.ts";

/** What an answer says of its rows: the preview and read facts in its evidence, and the facts its step keeps. */
export type EnvironmentCallRows = {
  evidence: JsonObject;
  draft: ReturnType<typeof environmentDataAnswer>["draft"];
  /** The rows were read, and the project's captures could not take them: they are no result, and the model is still shown what was read. */
  unkept?: { code: "environment.data_capture_unwritten"; message: string };
  /**
   * Puts on the answer the rows' column schema, the record output its step is
   * saved with, and the rows themselves, which no log or model packet holds: by
   * their capture, or, where there is nowhere to capture them, as the node's own
   * private output. Rows that could not be kept are no output of the answer.
   */
  attach(answer: AutomationStudioLlmEvidenceToolExecutionResult): AutomationStudioLlmEvidenceToolExecutionResult;
};

/**
 * One read's rows as its answer carries them. Rows the client answered with are
 * first written, whole, to the project's captures, so the result path takes them
 * from there and never from what a model was shown; rows it streamed (`streamed`)
 * are there already. A store that does not take them is said (`unkept`), never
 * thrown: the call was made, and what it read is in hand.
 */
export async function environmentCallRows(context: EnvironmentCallContext, input: Pick<EnvironmentNodeCallScope, "projectId" | "flowId" | "callId">, sessionId: string, node: string, data: EnvironmentReadData, held: EnvironmentHeldValues, streamed?: EnvironmentDataCapture): Promise<EnvironmentCallRows> {
  const { environment, captures, views } = context;
  const answer = environmentDataAnswer({ environment, data, held, runData: views.rows, scope: { projectId: input.projectId, flowId: input.flowId } });
  const drafted = (given: AutomationStudioLlmEvidenceToolExecutionResult) => ({ ...given, ...draftedStep(given, environmentRecordOutput(node, data, held)) });
  let capture = streamed;
  if (capture === undefined && captures?.available() === true) {
    try {
      capture = await keepEnvironmentDataCapture(captures, { projectId: input.projectId, sessionId }, data, { datasetId: environmentCaptureName(input.callId), sourceKey: environmentCaptureName(data.list?.key ?? node), schemaKey: environmentCaptureName(node) });
    } catch {
      return { evidence: answer.evidence, draft: answer.draft, unkept: { code: "environment.data_capture_unwritten", message: `The rows ${node} returned were read, and could not be kept.` }, attach: drafted };
    }
  }
  return {
    evidence: answer.evidence,
    draft: answer.draft,
    attach: (given) => {
      const onto = { ...drafted(given), ...(answer.recordSchema === undefined ? {} : { recordSchema: answer.recordSchema }) };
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
