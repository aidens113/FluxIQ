import type { Environment, EnvironmentHeldValues } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject, JsonValue } from "../../../../core/index.ts";
import type { EnvironmentReadData } from "../read/index.ts";
import { environmentCellForModel } from "./cell.ts";
import { environmentConditionName } from "./condition-name.ts";
import { estimateEnvironmentDataTokens } from "./estimate.ts";

/** A value that is an address rather than words, as Core's reader of a row's label tells one. */
const ADDRESS = /^(?:[a-z][a-z\d+.-]*:\/\/|\/)/iu;

type LeftOutRow = NonNullable<EnvironmentReadData["conditions"]>["leftOut"][number];
type Group = { failed: readonly number[]; rows: JsonObject[]; observations: (JsonObject | null)[]; marks: (JsonValue | null)[]; total: number };
type Text = (value: JsonValue | undefined) => string;

/**
 * What a read's conditions left out, in Core's own `readRows` shape
 * (`runtime/result-verification/build-test/read-rows.ts`), which the result
 * feed and the judge read: per condition, the rows it alone turned down, and per
 * set of conditions, the rows they turned down together. A row is its label, the
 * first shown column holding words, and what the condition tested on it.
 *
 * As many rows as fit `allowance` are named, and each group says how many more
 * it has; every left-out row stays captured and in reach of `core.show_more`.
 */
export function environmentLeftOutRows(environment: Environment, data: EnvironmentReadData, held: EnvironmentHeldValues, allowance: number): { readRows?: JsonObject; estimatedTokens: number } {
  const conditions = data.conditions;
  if (!conditions || conditions.leftOut.length === 0) return { estimatedTokens: 0 };
  const name = (place: number): string => environmentConditionName(conditions, place);
  const text: Text = (value) => String(environmentCellForModel(environment, value, held) ?? "").trim();
  const shown = new Map(data.columns.filter((column) => column.kind === "value").map((column, place) => [column.id, place]));
  const groups = new Map<string, Group>();
  let estimatedTokens = 0;
  let full = false;
  for (const entry of conditions.leftOut) {
    const failed = [...entry.failed].sort((a, b) => a - b);
    const key = failed.join(",");
    const group: Group = groups.get(key) ?? { failed, rows: [], observations: [], marks: [], total: 0 };
    groups.set(key, group);
    group.total += 1;
    if (full) continue;
    const tested = failed.length === 1 ? conditions.tested[failed[0]!]?.column : undefined;
    const row = labelled(entry.row, shown, tested, text);
    if (!row) continue;
    const observation = tested === undefined ? null : observed(entry, failed[0]!, tested, text);
    const marks = entry.marks ? entry.marks.map((mark): JsonObject => ({ kind: mark.kind, said: text(mark.said), ...(mark.entity === undefined ? {} : { entity: text(mark.entity) }) })) : null;
    const cost = estimateEnvironmentDataTokens([row, observation, marks]) + (group.rows.length === 0 ? estimateEnvironmentDataTokens([failed.map(name), failed]) + 40 : 1);
    if (estimatedTokens + cost > allowance) {
      full = true;
      continue;
    }
    estimatedTokens += cost;
    group.rows.push(row);
    group.observations.push(observation);
    group.marks.push(marks);
  }
  const said = (group: Group): JsonObject => ({
    rows: group.rows,
    ...(group.total > group.rows.length ? { rowsNotShown: group.total - group.rows.length } : {}),
    ...(group.observations.some((entry) => entry !== null) ? { observations: group.observations } : {}),
    ...(group.marks.some((entry) => entry !== null) ? { marks: group.marks } : {})
  });
  const named = [...groups.values()].filter((group) => group.rows.length > 0);
  const alone = named.filter((group) => group.failed.length === 1).map((group): JsonObject => ({ condition: name(group.failed[0]!), conditionIndex: group.failed[0]!, ...said(group) }));
  const together = named.filter((group) => group.failed.length > 1).map((group): JsonObject => ({ conditions: group.failed.map(name), conditionIndexes: [...group.failed], ...said(group) }));
  if (named.length === 0) return { estimatedTokens: 0 };
  return { readRows: { ...(alone.length > 0 ? { leftOutOnlyByThis: alone } : {}), ...(together.length > 0 ? { leftOutTogether: together } : {}) }, estimatedTokens };
}

/** A row as its label and, where it is another column, the value the condition tested; nothing for a row showing no words. */
function labelled(row: JsonObject, shown: ReadonlyMap<string, number>, tested: string | undefined, text: Text): JsonObject | undefined {
  // Read by what the row holds, not by every column there is: many rows hold few of many columns.
  const cells = Object.keys(row).filter((id) => shown.has(id)).sort((one, other) => shown.get(one)! - shown.get(other)!).flatMap((id): [string, string][] => {
    const value = text(row[id]);
    return value ? [[id, value]] : [];
  });
  const label = cells.find(([, value]) => /\p{L}/u.test(value) && !ADDRESS.test(value)) ?? cells[0];
  if (!label) return undefined;
  return { [label[0]]: label[1], ...(tested !== undefined && tested !== label[0] ? { [tested]: text(row[tested]) } : {}) };
}

/** What the condition read on the item, in Core's witness shape; null where the client did not say which item it was. */
function observed(entry: LeftOutRow, conditionIndex: number, tested: string, text: Text): JsonObject | null {
  if (!entry.position) return null;
  const at: JsonObject = { conditionIndex, source: "field", page: entry.position.part, item: entry.position.item };
  const value = entry.row[tested];
  return value === undefined || value === null ? { ...at, state: "absent" } : { ...at, state: "present", value: text(value) };
}
