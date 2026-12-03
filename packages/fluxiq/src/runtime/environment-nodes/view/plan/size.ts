import { ENVIRONMENT_VIEW_MIN_RUN_LENGTH } from "../min-run-length.ts";
import { environmentViewLineBytes } from "./line-bytes.ts";
import type { PlannedNode, PlannedRun } from "./planned.ts";
import { environmentViewRunLine } from "./run-line.ts";

/** The bytes a plan's lines take, with their line breaks, when its runs show as many records as `counts` says (by id), else all they have. */
export function plannedBytes(runs: readonly PlannedRun[], counts: ReadonlyMap<string, number>): number {
  return sum(runs, (run) => {
    const count = plannedRunCount(run, counts);
    const line = count < run.nodes.length ? plannedRunLineBytes(run, count) : 0;
    return plannedRecordBytes(run.records.slice(0, count), counts) + line;
  });
}

/** The bytes of these records' lines, and of the runs in them. */
export function plannedRecordBytes(records: readonly PlannedNode[][], counts: ReadonlyMap<string, number>): number {
  return sum(records, (record) => sum(record, (node) => node.bytes + plannedBytes(node.runs, counts)));
}

/** The bytes of a record's own lines: every line of it that no list within it holds. */
export function plannedOwnBytes(record: readonly PlannedNode[]): number {
  return sum(record, (node) => node.bytes + sum(node.runs, (run) => (run.nodes.length < ENVIRONMENT_VIEW_MIN_RUN_LENGTH ? sum(run.records, plannedOwnBytes) : 0)));
}

/** The bytes of the line a run of which `count` records are shown ends with. */
export function plannedRunLineBytes(run: PlannedRun, count: number): number {
  return environmentViewLineBytes(environmentViewRunLine(run, count).text);
}

/** How many records the run shows under these counts. */
export function plannedRunCount(run: PlannedRun, counts: ReadonlyMap<string, number>): number {
  return counts.get(run.id) ?? run.nodes.length;
}

function sum<Item>(items: readonly Item[], of: (item: Item) => number): number {
  return items.reduce((total, item) => total + of(item), 0);
}
