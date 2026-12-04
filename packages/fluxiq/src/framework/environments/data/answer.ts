import type { Environment, EnvironmentHeldValues } from "@fluxiq/contracts/environment-nodes";
import type { AutomationStudioRecordSchema } from "@fluxiq/contracts/records";
import type { JsonObject } from "../../../core/index.ts";
import type { AutomationStudioLlmEvidenceToolExecutionResult } from "../../../runtime/llm/index.ts";
import { ENVIRONMENT_DATA_TOKEN_ALLOWANCE, environmentDataPreview, environmentLeftOutRows, environmentRowTables } from "./model/index.ts";
import type { EnvironmentRunData } from "./more/index.ts";
import type { EnvironmentReadData } from "./read/index.ts";
import { environmentConditionAccount, environmentListCode, environmentRecordSchema } from "./result/index.ts";

/** What one call's answer says of the rows it read. */
export type EnvironmentDataAnswer = {
  /** Members of the call's evidence: `data` (the preview), and `listKey`, `place` and `readRows` where the read says them, at the top, where Core reads them. */
  evidence: JsonObject;
  /** The answer's `recordSchema`; absent for rows with no column to hold. */
  recordSchema?: AutomationStudioRecordSchema | null;
  /** Members of the answer's draft statement. Core carries them only on a call that only observes. */
  draft: Pick<NonNullable<AutomationStudioLlmEvidenceToolExecutionResult["draft"]>, "reads" | "conditions">;
};

/**
 * One read's answer, made once: what the model is shown of it, within one
 * allowance for its rows and its left-out rows together, the rows kept for
 * `core.show_more`, and the facts the result path takes. The rows themselves go
 * on the answer privately (`attachEnvironmentDataCapture`).
 */
export function environmentDataAnswer(input: { environment: Environment; data: EnvironmentReadData; held: EnvironmentHeldValues; runData: EnvironmentRunData; scope: { projectId: string; flowId: string }; allowance?: number }): EnvironmentDataAnswer {
  const { environment, data, held } = input;
  const allowance = input.allowance ?? ENVIRONMENT_DATA_TOKEN_ALLOWANCE;
  const tables = environmentRowTables(environment, data, held);
  const ids = input.runData.keep(input.scope, tables);
  // The rows left out are named first, in at most half: the judge of the rows needs both.
  const leftOut = environmentLeftOutRows(environment, data, held, Math.floor(allowance / 2));
  const code = data.list === undefined ? undefined : environmentListCode(environment, data.list);
  const schema = environmentRecordSchema(data, { held });
  const conditions = environmentConditionAccount(environment, data, held);
  return {
    evidence: {
      data: environmentDataPreview({ data, held, table: tables.rows, runId: ids.rows, allowance: allowance - leftOut.estimatedTokens, leftOut: { runId: ids.leftOut, total: tables.leftOut.total }, ...(conditions === undefined ? {} : { conditions }) }),
      ...(code === undefined ? {} : { listKey: code }),
      ...(data.list?.place === undefined ? {} : { place: data.list.place }),
      ...(leftOut.readRows === undefined ? {} : { readRows: leftOut.readRows })
    },
    ...(schema === undefined ? {} : { recordSchema: schema }),
    draft: { ...(code === undefined ? {} : { reads: code }), ...(conditions === undefined ? {} : { conditions }) }
  };
}
