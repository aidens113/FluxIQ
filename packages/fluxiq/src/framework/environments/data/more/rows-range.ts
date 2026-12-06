import type { JsonObject } from "../../../../core/index.ts";
import { CORE_SHOW_MORE_TOOL_ID, coreShowMoreParamsSchema } from "../../../../runtime/environment-nodes/index.ts";
import { MODEL_VIEW_ALLOWANCE_TOKENS } from "../../../../runtime/model-presentation/index.ts";
import { environmentRowsThatFit } from "../model/index.ts";
import type { EnvironmentRunData } from "./run-data.ts";

/** A range of rows as the model reads it, or why there is none. */
export type EnvironmentRowsRange = { ok: true; evidence: JsonObject } | { ok: false; code: string; message: string };

/**
 * `core.show_more` over rows: a range of one read's rows (or of the rows its
 * conditions left out), as many of them as fit the allowance and always the
 * first, with the counts and where to go on from. Undefined when the call names
 * no rows, so the caller answers it as a range of the view.
 */
export function environmentRowsRange(runData: EnvironmentRunData, scope: { projectId: string; flowId: string }, params: unknown, allowance: number = MODEL_VIEW_ALLOWANCE_TOKENS): EnvironmentRowsRange | undefined {
  const named: unknown = typeof params === "object" && params !== null && !Array.isArray(params) ? (params as JsonObject).run : undefined;
  if (typeof named !== "string" || !/^rows-\d+(?:-left-out)?$/u.test(named)) return undefined;
  const parsed = coreShowMoreParamsSchema.safeParse(params);
  if (!parsed.success) return { ok: false, code: `${CORE_SHOW_MORE_TOOL_ID}.invalid`, message: "Give a run id, a startIndex and an endIndexExclusive." };
  const { run, startIndex, endIndexExclusive } = parsed.data;
  const table = runData.table(scope, run);
  if (!table) {
    const held = runData.handles(scope);
    const available = held.length ? held.join(", ") : "none";
    return { ok: false, code: `${CORE_SHOW_MORE_TOOL_ID}.unknown_rows`, message: `This run holds no rows "${run}". Valid row handles: ${available}. Run the read again if none holds what you need.` };
  }
  if (startIndex >= endIndexExclusive || endIndexExclusive > table.total) return { ok: false, code: `${CORE_SHOW_MORE_TOOL_ID}.out_of_range`, message: `"${run}" has ${table.total} rows; ask for a range inside 0 to ${table.total}.` };
  const fit = environmentRowsThatFit(table, { startIndex, endIndexExclusive }, allowance, true);
  const end = startIndex + fit.rows.length;
  return {
    ok: true,
    evidence: {
      run,
      columns: [...table.columns],
      rows: fit.rows,
      range: { startIndex, endIndexExclusive: end },
      asked: { startIndex, endIndexExclusive },
      captured: table.total,
      estimate: { allowanceEstimatedTokens: allowance, estimatedTokens: fit.estimatedTokens, method: "core:utf8-bytes/3 (estimate)" },
      ...(end < endIndexExclusive ? { note: `These are as many of the rows asked for as fit an estimated ${allowance}-token allowance. Go on from startIndex ${end}.` } : {})
    }
  };
}
