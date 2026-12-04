import { estimateAutomationStudioLlmTokensFromUtf8Bytes } from "../../models/limits/index.ts";
import { measureEnvironmentPlan, plannedRunLineBytes, type MeasuredPlan, type MeasuredRun, type PlannedRun } from "./plan/index.ts";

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
  const measured = measureEnvironmentPlan(plan);
  // The last line has no line break after it.
  const fits = (planBytes: number): boolean => estimateAutomationStudioLlmTokensFromUtf8Bytes(input.headBytes + planBytes - 1) <= input.allowance;
  if (fits(measured.recordBytes.reduce((total, bytes) => total + bytes, 0))) return new Map();
  let low = 0;
  let high = measured.runs.reduce((most, { lengths }) => Math.max(most, lengths?.at(-1) ?? 0), 0);
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (fits(cutTo(measured, middle).bytes)) low = middle;
    else high = middle - 1;
  }
  const cut = cutTo(measured, low);
  giveBack(measured, cut, fits);
  return cut.counts;
}

/** A plan cut: how many records each cut run shows (by id), the bytes each record takes with the runs within it cut, and the plan's bytes. */
type Cut = { counts: Map<string, number>; recordBytes: number[]; bytes: number };

/** Every run longer than `length` cut to it, where that saves anything: the runs within a run before it. */
function cutTo(plan: MeasuredPlan, length: number): Cut {
  const counts = new Map<string, number>();
  const recordBytes = [...plan.recordBytes];
  let bytes = 0;
  for (let index = plan.runs.length - 1; index >= 0; index -= 1) {
    const measured = plan.runs[index]!;
    const { run, lengths } = measured;
    let whole = 0;
    for (let place = 0; place < run.records.length; place += 1) whole += recordBytes[measured.firstRecord + place]!;
    const past = lengths === undefined ? -1 : firstPast(lengths, length);
    if (past >= 0) {
      const count = Math.max(1, past);
      let rest = 0;
      for (let place = count; place < run.records.length; place += 1) rest += recordBytes[measured.firstRecord + place]!;
      const line = saves(run, count, rest);
      if (line !== undefined) {
        counts.set(run.id, count);
        whole += line - rest;
      }
    }
    const record = plan.within[index];
    if (record === undefined) bytes += whole;
    else recordBytes[record]! += whole;
  }
  return { counts, recordBytes, bytes };
}

/**
 * Shows one more record of each cut run in turn, shortest first, while the whole
 * still fits. A run within a record not yet shown waits for it, so the bytes of
 * such a record stay what they were when the plan was cut.
 */
function giveBack(plan: MeasuredPlan, cut: Cut, fits: (bytes: number) => boolean): void {
  const { counts, recordBytes } = cut;
  let { bytes } = cut;
  /** What the records a run does not show would take. */
  const rests = new Map<MeasuredRun, number>();
  const revealed: MeasuredRun[] = [];
  // The runs whose line comes into view with these, the cut ones gathered.
  const reveal = (runs: readonly number[]): void => {
    const left = [...runs];
    for (let index = left.pop(); index !== undefined; index = left.pop()) {
      const measured = plan.runs[index]!;
      const { run, firstRecord } = measured;
      const count = counts.get(run.id) ?? run.records.length;
      if (count < run.records.length) {
        let rest = 0;
        for (let place = count; place < run.records.length; place += 1) rest += recordBytes[firstRecord + place]!;
        rests.set(measured, rest);
        revealed.push(measured);
      }
      for (let place = 0; place < count; place += 1) for (const inner of plan.runsWithin[firstRecord + place] ?? []) left.push(inner);
    }
  };
  const first: number[] = [];
  plan.within.forEach((record, index) => {
    if (record === undefined) first.push(index);
  });
  reveal(first);
  let waiting: MeasuredRun[] = [];
  for (let given = true; given; ) {
    given = false;
    // Shortest first, those of one length in view order, which is the order their records are numbered in.
    waiting = [...waiting, ...revealed.splice(0)].sort((one, other) => one.lengths!.at(-1)! - other.lengths!.at(-1)! || one.firstRecord - other.firstRecord);
    const still: MeasuredRun[] = [];
    for (const measured of waiting) {
      const { run, firstRecord } = measured;
      const now = counts.get(run.id)!;
      const rest = rests.get(measured)!;
      const afterNext = rest - recordBytes[firstRecord + now]!;
      const line = saves(run, now + 1, afterNext);
      const more = bytes - plannedRunLineBytes(run, now) + (line === undefined ? rest : rest - afterNext + line);
      if (!fits(more)) continue;
      bytes = more;
      given = true;
      const next = line === undefined ? run.records.length : now + 1;
      for (let place = now; place < next; place += 1) reveal(plan.runsWithin[firstRecord + place] ?? []);
      if (line === undefined) {
        counts.delete(run.id);
        continue;
      }
      counts.set(run.id, next);
      rests.set(measured, afterNext);
      still.push(measured);
    }
    waiting = still;
  }
}

/** The bytes of the line standing for the records left unshown when only `count` are, where those, `rest` bytes of them, take more. */
function saves(run: PlannedRun, count: number, rest: number): number | undefined {
  if (count >= run.nodes.length) return undefined;
  const line = plannedRunLineBytes(run, count);
  return line < rest ? line : undefined;
}

/** The first of these rising lengths past `length`, or -1. */
function firstPast(lengths: readonly number[], length: number): number {
  let low = 0;
  let high = lengths.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (lengths[middle]! > length) high = middle;
    else low = middle + 1;
  }
  return low < lengths.length ? low : -1;
}
