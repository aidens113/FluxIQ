// One record per settled need, as a `NNNN-need` step folder (I4).
//
// It holds the need's kind and id, each handler's turn, who settled it and how it ended. Never the
// ask's text, a handler's note, the permission sentence, a link or anything about the environment.
// Best-effort, as every step folder is: nothing is written when the step log is off, and a record
// that cannot be written never touches the run it records.

import type { NeedKind } from "@fluxiq/contracts/fluxnode";
import type { JsonObject } from "../../../../core/index.ts";
import { automationStudioLlmStepLogEvent } from "../../../llm/step-log/index.ts";
import type { AutomationStudioNeedHandlerTrace, AutomationStudioNeedLog, AutomationStudioNeedStatus } from "../types.ts";

/** The step log's own writer: a `need` event step. */
export const AUTOMATION_STUDIO_NEED_STEP_LOG: AutomationStudioNeedLog = (fields, summary) => automationStudioLlmStepLogEvent("need", fields, summary);

/** Hands one settled need's record to `log`, and never lets the writer fail the caller. */
export function automationStudioNeedLogWrite(
  log: AutomationStudioNeedLog,
  record: { needKind: NeedKind; needId: string; handlers: readonly AutomationStudioNeedHandlerTrace[]; resolvedBy: string | null; status: AutomationStudioNeedStatus }
): void {
  const fields: JsonObject = {
    needKind: record.needKind,
    needId: record.needId,
    handlers: record.handlers.map((turn) => ({ id: turn.id, level: turn.level, outcome: turn.outcome, reason: turn.reason, ms: turn.ms })),
    resolvedBy: record.resolvedBy,
    status: record.status
  };
  const tried = record.handlers.length === 1 ? "1 handler" : `${record.handlers.length} handlers`;
  const summary = `${record.needKind} need ${record.status}${record.resolvedBy ? ` by ${record.resolvedBy}` : ""} after ${tried}`;
  try {
    log(fields, summary);
  } catch {
    /* best-effort: a record that cannot be written never fails the run it records */
  }
}
