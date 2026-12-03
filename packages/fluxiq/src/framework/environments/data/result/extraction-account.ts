import type { Environment, EnvironmentHeldValues } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject, JsonValue } from "../../../../core/index.ts";
import { environmentCellForModel } from "../model/index.ts";
import type { EnvironmentReadData } from "../read/index.ts";

/**
 * A read's own account as a run keeps it, in the `extraction` shape Core's
 * summary reads (`service/summaries/extraction-summary.ts`): its counts, its
 * shown columns and which some row lacks, and, whole, every row its conditions
 * left out with the conditions that did. A dispatched read puts it beside its
 * rows, so a saved Flow's own run tells the judge what it left out.
 */
export function environmentExtractionAccount(environment: Environment, data: EnvironmentReadData, held: EnvironmentHeldValues): JsonObject {
  const fieldNames = data.columns.filter((column) => column.kind === "value").map((column) => column.id);
  const conditions = data.conditions;
  const leftOut = conditions?.leftOut ?? [];
  const text = (value: JsonValue | undefined): string | null => {
    const cell = environmentCellForModel(environment, value, held);
    return cell === null ? null : String(cell);
  };
  const account: JsonObject = {
    recordCount: data.rows.length,
    pagesRead: 1,
    itemsSeen: data.rows.length + leftOut.length,
    truncated: data.coverage?.complete === false,
    fieldNames,
    missingFields: fieldNames.filter((id) => data.rows.some((row) => row[id] === undefined || row[id] === null)),
    ...(data.coverage?.more === true ? { listContinues: { kind: "unknown", evidence: "unknown" } } : {})
  };
  if (!conditions) return account;
  // Per condition, the rows it turned down, those it alone did leading, as the summary takes them.
  const lists = conditions.tested.map((_condition, place) => {
    const mine = leftOut.filter((entry) => entry.failed.includes(place));
    const alone = mine.filter((entry) => entry.failed.length === 1);
    return { alone: alone.length, entries: [...alone, ...mine.filter((entry) => entry.failed.length > 1)] };
  });
  account.conditions = {
    applied: data.rows.length + leftOut.length,
    kept: data.rows.length,
    rejected: lists.map((list) => list.entries.length),
    unfiltered: false,
    alone: lists.map((list) => list.alone)
  };
  account.rejectedSamples = lists.map((list) => list.entries.map((entry): JsonObject => Object.fromEntries(fieldNames.map((id) => [id, text(entry.row[id])]))));
  account.rejectedSamplesAlone = lists.map((list) => list.alone);
  if (leftOut.some((entry) => entry.position)) {
    account.rejectedObservations = lists.map((list, place) => list.entries.map((entry): JsonObject | null => {
      const tested = conditions.tested[place]?.column;
      if (!entry.position || tested === undefined) return null;
      const at: JsonObject = { conditionIndex: place, source: "field", page: entry.position.part, item: entry.position.item };
      const value = text(entry.row[tested]);
      return value === null ? { ...at, state: "absent" } : { ...at, state: "present", value };
    }));
  }
  if (leftOut.some((entry) => entry.marks)) {
    account.rejectedMarks = lists.map((list) => list.entries.map((entry): JsonValue => (entry.marks ? entry.marks.map((mark): JsonObject => ({ kind: mark.kind, said: text(mark.said) ?? "", ...(mark.entity === undefined ? {} : { entity: text(mark.entity) ?? "" }) })) : null)));
  }
  return account;
}
