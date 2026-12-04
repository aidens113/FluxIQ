import type { Environment } from "@fluxiq/contracts/environment-nodes";
import type { AutomationStudioDatasetCaptureReceipt, AutomationStudioDatasetCaptureRef } from "@fluxiq/contracts/records";
import type { JsonObject, JsonValue } from "../../../core/index.ts";
import { AutomationStudioDatasetCaptureReadError, readAutomationStudioDatasetCaptureRecords, type AutomationStudioDatasetCaptureDataValue } from "../../../engine/automation/records/source/index.ts";
import type { EnvironmentNodeRules } from "../../../runtime/environment-nodes/index.ts";
import type { EnvironmentDataCaptures } from "./captures.ts";
import { readEnvironmentData, type EnvironmentReadData } from "./read/index.ts";

/** The capture a read's rows are kept in: its receipts and how much of the source it holds, never the records a client wrote. */
export type EnvironmentDataCapture = Omit<AutomationStudioDatasetCaptureDataValue, "records">;

/**
 * - `rows`: the data, read whole, with the capture its rows were streamed to, when they were.
 * - `other`: not rows, which the call answers as it does any client value.
 * - `unread`: rows nobody can read, with why in a code and in words. `code` says
 *   whether they are no rows (`environment.data_malformed`) or were streamed and
 *   could not be read back (`environment.data_capture_unread`).
 */
export type EnvironmentAnswerReading =
  | { status: "rows"; data: EnvironmentReadData; capture?: EnvironmentDataCapture }
  | { status: "other" }
  | { status: "unread"; code: "environment.data_malformed" | "environment.data_capture_unread"; message: string };

/**
 * Reads what a client answered for an action that returns rows, for every path
 * that makes one: a model's call, a step run again, and a saved Flow's step live
 * or offline. Rows the client streamed are read back whole from the project's
 * own captures (`captures.reader`), each checked against its receipt; with
 * nowhere to read them, or no project to read them of, they are unread, never an
 * empty read. Whatever the store answers, nothing is thrown: the call that asked
 * was already made.
 */
export async function readEnvironmentAnswerData(
  context: { environment: Environment; rules: EnvironmentNodeRules; captures?: EnvironmentDataCaptures | undefined },
  answer: { node: string; payload: JsonObject | undefined; data: JsonValue | undefined },
  by: { projectId: () => string | undefined; signal?: AbortSignal | undefined }
): Promise<EnvironmentAnswerReading> {
  const { environment, rules, captures } = context;
  const { node, data } = answer;
  const reading = readEnvironmentData(environment, rules, data);
  if (reading.status === "malformed") return { status: "unread", code: "environment.data_malformed", message: `The data ${node} returned is not readable as rows: ${reading.issues.join("; ")}.` };
  if (reading.status !== "capture_needed") return reading;
  const unread = (why: string): EnvironmentAnswerReading => ({ status: "unread", code: "environment.data_capture_unread", message: `The rows ${node} returned were streamed as a capture, and ${why}.` });
  const receipts = answer.payload?.datasetCaptures;
  const projectId = by.projectId();
  if (captures?.available() !== true || projectId === undefined || !Array.isArray(receipts)) return unread("there is nowhere to read it back from");
  let streamed: AutomationStudioDatasetCaptureDataValue;
  try {
    const recordsCapture = (data as JsonObject).recordsCapture as unknown as AutomationStudioDatasetCaptureRef;
    streamed = await readAutomationStudioDatasetCaptureRecords({ reader: captures.reader(projectId), recordsCapture, datasetCaptures: receipts as unknown as AutomationStudioDatasetCaptureReceipt[], signal: by.signal });
  } catch (error) {
    return unread(`it could not be read back (${error instanceof AutomationStudioDatasetCaptureReadError ? error.message : "capture.read_failed"})`);
  }
  const { records, ...capture } = streamed;
  const whole = readEnvironmentData(environment, rules, data, records);
  return whole.status === "rows" ? { ...whole, capture } : unread("it does not read as rows");
}
