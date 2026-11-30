import type { AutomationStudioRecordSchema, AutomationStudioRecordSourceLineage } from "@fluxiq/contracts/records";
import type { AutomationStudioSourceCapturedOutputBinding } from "./output-binding.ts";

/** One actual capture dispatch, before any later dispatch can replace its public output aliases. */
export type AutomationStudioSourceCapturedEvent = {
  /** Host-issued run namespace plus monotonic dispatch sequence; labels may repeat across whole-child retries. */
  readonly occurrenceId: string;
  /** Actual frame identity for matching child retry/replacement outcomes to their saved traces. */
  readonly invocationId?: string;
  readonly nodeId: string;
  readonly attemptId: string;
  readonly callFlowAttemptPath: readonly string[];
  readonly effectOrdinal: number;
  readonly status: "succeeded" | "failed";
  readonly source: AutomationStudioRecordSourceLineage;
  /** Empty opaque carrier. Only verified binding grants private .of(read) authority; dispatch status remains separate. */
  readonly read: object;
  readonly outputs: readonly AutomationStudioSourceCapturedOutputBinding[];
  readonly schema?: AutomationStudioRecordSchema;
};
