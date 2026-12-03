import { estimateAutomationStudioLlmTokensFromUtf8Bytes } from "../../models/limits/index.ts";
import { ENVIRONMENT_VIEW_MIN_RUN_LENGTH } from "./min-run-length.ts";
import { plannedBytes, plannedOwnBytes, plannedRecordBytes, plannedRunCount, plannedRunLineBytes, type PlannedNode, type PlannedRun } from "./plan/index.ts";

/**
 * How many records each collapsed run of a plan shows so the whole stands within
 * the allowance; a run it does not name shows all it has. Nothing is collapsed
 * while the plan fits.
 *
 * Past the allowance the longest runs are cut first, all to one length: the
 * greatest for which the whole fits, so a run no longer than it stays whole. A
 * run's length is the text of its own records, the runs within them apart: a
 * list of lists is cut in its lists, and a menu of many words stays whole where
 * a list of long records is what fills the view. Every run keeps its first
 * record, and one is cut only where that makes the text shorter. What is left of
 * the allowance then goes back a record at a time, the shortest runs first,
 * until no cut run can show one more. A plan whose runs cannot bring it inside
 * the allowance is cut as far as it goes and stands over it: nothing else is
 * ever cut.
 *
 * Sizes come from lines already written, so nothing is written again here.
 * `headBytes` is what stands above the plan.
 */
export function fitEnvironmentPlan(plan: readonly PlannedRun[], input: { allowance: number; headBytes: number }): Map<string, number> {
  const bytesOf = (counts: ReadonlyMap<string, number>): number => input.headBytes + plannedBytes(plan, counts);
  // The last line has no line break after it.
  const fits = (bytes: number): boolean => estimateAutomationStudioLlmTokensFromUtf8Bytes(bytes - 1) <= input.allowance;
  const whole = new Map<string, number>();
  if (fits(bytesOf(whole))) return whole;
  const lengths = new Map<PlannedRun, number[]>();
  measure(plan, lengths);
  let low = 0;
  let high = [...lengths.values()].reduce((most, upTo) => Math.max(most, upTo.at(-1)!), 0);
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (fits(bytesOf(cutTo(plan, middle, lengths)))) low = middle;
    else high = middle - 1;
  }
  const counts = cutTo(plan, low, lengths);
  giveBack(plan, counts, { bytes: bytesOf(counts), fits, lengths });
  return counts;
}

/** Each run that may be cut, with its length up to and with each record. */
function measure(runs: readonly PlannedRun[], lengths: Map<PlannedRun, number[]>): void {
  for (const run of runs) {
    measure(runsWithin(run.records), lengths);
    if (run.nodes.length < ENVIRONMENT_VIEW_MIN_RUN_LENGTH) continue;
    let upTo = 0;
    lengths.set(run, run.records.map((record) => (upTo += plannedOwnBytes(record))));
  }
}

/** How many records each run longer than `length` shows when cut to it, where that saves anything. */
function cutTo(plan: readonly PlannedRun[], length: number, lengths: ReadonlyMap<PlannedRun, readonly number[]>): Map<string, number> {
  const counts = new Map<string, number>();
  const visit = (run: PlannedRun): void => {
    runsWithin(run.records).forEach(visit);
    const past = lengths.get(run)?.findIndex((upTo) => upTo > length) ?? -1;
    const count = Math.max(1, past);
    if (past >= 0 && savesByShowing(run, count, counts)) counts.set(run.id, count);
  };
  plan.forEach(visit);
  return counts;
}

/** Shows one more record of each cut run in turn, shortest first, while the whole still fits. */
function giveBack(plan: readonly PlannedRun[], counts: Map<string, number>, from: { bytes: number; fits: (bytes: number) => boolean; lengths: ReadonlyMap<PlannedRun, readonly number[]> }): void {
  let { bytes } = from;
  const lengthOf = (run: PlannedRun): number => from.lengths.get(run)!.at(-1)!;
  const asFarAsItFits = new Set<string>();
  for (let given = true; given; ) {
    given = false;
    const cut = shownRuns(plan, counts).filter(({ id }) => counts.has(id) && !asFarAsItFits.has(id)).sort((one, other) => lengthOf(one) - lengthOf(other));
    for (const run of cut) {
      const now = counts.get(run.id)!;
      const next = savesByShowing(run, now + 1, counts) ? now + 1 : run.nodes.length;
      const lineThen = next < run.nodes.length ? plannedRunLineBytes(run, next) : 0;
      const more = bytes + plannedRecordBytes(run.records.slice(now, next), counts) + lineThen - plannedRunLineBytes(run, now);
      if (!from.fits(more)) {
        asFarAsItFits.add(run.id);
        continue;
      }
      if (next < run.nodes.length) counts.set(run.id, next);
      else counts.delete(run.id);
      bytes = more;
      given = true;
    }
  }
}

/** Whether showing only `count` leaves records unshown that take more than the line standing for them. */
function savesByShowing(run: PlannedRun, count: number, counts: ReadonlyMap<string, number>): boolean {
  return count < run.nodes.length && plannedRunLineBytes(run, count) < plannedRecordBytes(run.records.slice(count), counts);
}

const runsWithin = (records: readonly PlannedNode[][]): PlannedRun[] => records.flatMap((record) => record.flatMap((node) => node.runs));

/** Every run that has a line in the view, in order. */
const shownRuns = (runs: readonly PlannedRun[], counts: ReadonlyMap<string, number>): PlannedRun[] =>
  runs.flatMap((run) => [run, ...shownRuns(runsWithin(run.records.slice(0, plannedRunCount(run, counts))), counts)]);
