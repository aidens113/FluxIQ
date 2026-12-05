import { CORE_SHOW_MORE_TOOL_ID } from "../../../../runtime/environment-nodes/index.ts";
import type { JsonObject, JsonPrimitive } from "../../../../core/index.ts";
import { MODEL_VIEW_PREVIEW_ROWS, modelViewFirst } from "../../../../runtime/model-presentation/index.ts";
import type { EnvironmentReadColumn, EnvironmentReadData } from "../read/index.ts";
import { environmentConditionName } from "./condition-name.ts";
import { estimateEnvironmentDataTokens } from "./estimate.ts";
import { environmentColumnLabel } from "./label.ts";
import { environmentRowsThatFit } from "./rows-that-fit.ts";
import type { EnvironmentRowTable } from "./table.ts";
import { environmentDataText } from "./text.ts";

const METHOD = "core:utf8-bytes/3 (estimate)";
/** Estimated tokens the counts take more when rows are shown than when none is. */
const COUNTS = 16;

/**
 * A data result as the model is shown it: what was captured and how much of it
 * is shown, every column it may name with its type, and a compact sample of
 * leading rows within the allowance, each a list of cells in the columns' order.
 * Only this is bounded: the captured rows, the Flow's rows, replay and the
 * saved result keep every one.
 *
 * `runId` is what `core.show_more` reaches the rows by. Rows are lists, and
 * columns and labels are values, so no name a client wrote is a key of it, and
 * every one passes the screen a cell does.
 */
export function environmentDataPreview(input: { data: EnvironmentReadData; table: EnvironmentRowTable; runId: string; allowance: number; leftOut?: { runId: string; total: number }; conditions?: readonly { kept: number; rejected: number; keptValues: readonly string[] }[] }): JsonObject {
  const { data, table, runId, allowance } = input;
  const byId = new Map(data.columns.map((column) => [column.id, column]));
  const notShown = data.columns.filter((column) => !column.shown).length;
  const tested = data.conditions;
  const items = data.columns.filter((column) => column.kind === "node" && column.shown).map((column) => column.id);
  const allPartsCaptured = data.coverage?.complete === true && data.coverage?.more !== true;
  const preview = (rows: JsonPrimitive[][], estimatedTokens: number): JsonObject => {
    const note = previewNote(rows.length, table.total, runId, allPartsCaptured);
    return {
      run: runId,
      captured: table.total,
      shown: rows.length,
      coverage: data.coverage === undefined ? "not stated by the client" : coverage(data.coverage),
      columns: table.columns.map((id) => {
        const column = byId.get(id);
        const label = column === undefined ? id : environmentColumnLabel(column);
        return { name: id, ...(label === id ? {} : { label }), type: previewColumnType(column, id, data.rows) };
      }),
      ...(data.asked.length > 0 ? { asked: [...data.asked] } : {}),
      ...(items.length > 0 ? { itemColumns: items } : {}),
      ...(notShown > 0 ? { columnsCapturedButNotShown: notShown } : {}),
      ...(data.assumptions.length > 0 ? { namesReadAsOtherColumns: data.assumptions.map(({ path, written, column, how, score }) => ({ where: environmentDataText(path), written: environmentDataText(written), readAs: column, how, alike: score })) } : {}),
      ...(tested && input.conditions ? { conditions: input.conditions.map(({ kept, rejected, keptValues }, place, all) => ({ condition: environmentConditionName(tested, place), held: kept, turnedDown: rejected, ...said(keptValues, Math.floor(allowance / 2 / all.length)) })) } : {}),
      ...(input.leftOut && input.leftOut.total > 0 ? { leftOutByConditions: { total: input.leftOut.total, run: input.leftOut.runId } } : {}),
      rows,
      estimate: { allowanceEstimatedTokens: allowance, estimatedTokens, method: METHOD },
      ...(note === undefined ? {} : { note })
    };
  };
  const around = estimateEnvironmentDataTokens(preview([], allowance)) + COUNTS;
  const fit = environmentRowsThatFit(table, { startIndex: 0, endIndexExclusive: Math.min(table.total, MODEL_VIEW_PREVIEW_ROWS) }, allowance - around);
  return preview(fit.rows, around + fit.estimatedTokens);
}

function previewColumnType(column: EnvironmentReadColumn | undefined, id: string, rows: readonly JsonObject[]): string {
  if (!column) return "unknown";
  if (column.kind === "node") return "node";
  const found = new Set<string>();
  for (const row of rows) {
    const value = row[id];
    if (value !== undefined && value !== null) found.add(typeof value === "object" ? "json" : typeof value);
  }
  const declared = column.declared.valueType;
  if (found.size === 0) return declared ?? "unknown";
  if (found.size === 1) {
    const [only] = found;
    return (declared === "url" || declared === "datetime") && only === "string" ? declared : only!;
  }
  return "mixed";
}

function coverage(said: NonNullable<EnvironmentReadData["coverage"]>): JsonObject {
  return {
    complete: said.complete,
    ...(said.complete && said.more !== true ? { allPartsCaptured: true } : {}),
    ...(said.more === undefined ? {} : { listGoesOn: said.more }),
    ...(said.reason === undefined ? {} : { reason: said.reason })
  };
}

/**
 * The values a condition read on the rows it kept, as text: every one while they fit this condition's share of the
 * allowance (the shares together are half of it, the rows fit the rest), past it the leading ones and how many more
 * there are. Core's draft carries only words the answer shows, so what is shown here is what a step keeps of them.
 */
function said(values: readonly string[], share: number): JsonObject {
  const { shown, leftOut } = modelViewFirst(values, share);
  return { ...(shown.length > 0 ? { readOnKept: shown } : {}), ...(leftOut > 0 ? { moreReadOnKept: leftOut } : {}) };
}

/** Generic words: they name no environment, task or column. */
function previewNote(shown: number, total: number, runId: string, allPartsCaptured: boolean): string | undefined {
  const parts: string[] = [];
  if (allPartsCaptured) {
    parts.push(`All ${total} rows across all parts were captured (coverage.complete: true); no paging call is needed.`);
  }
  if (shown < total) {
    parts.push(
      `rows are the first ${shown} of the ${total} captured (compact preview). Every row is captured and passed on whole. `
      + `Write the Flow or processing for all of them, run it, then check its output against the request. To inspect more, call ${CORE_SHOW_MORE_TOOL_ID} with run "${runId}", startIndex ${shown} and endIndexExclusive up to ${total}.`
    );
  }
  return parts.length > 0 ? parts.join(" ") : undefined;
}
