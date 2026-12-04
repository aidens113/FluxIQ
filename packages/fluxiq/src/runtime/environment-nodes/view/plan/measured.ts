import { ENVIRONMENT_VIEW_MIN_RUN_LENGTH } from "../min-run-length.ts";
import type { PlannedRun } from "./planned.ts";

/**
 * A run of a plan measured. Its records are numbered across the whole plan, from
 * `firstRecord`. `lengths` is its length up to and with each record, the runs
 * within them apart; only a run that may be cut has it.
 */
export type MeasuredRun = { run: PlannedRun; firstRecord: number; lengths?: readonly number[] };

/** A plan measured: its runs in view order, the bytes of each record's own lines, the runs directly within each record, and the record each run is in. */
export type MeasuredPlan = { runs: readonly MeasuredRun[]; recordBytes: readonly number[]; runsWithin: readonly (readonly number[] | undefined)[]; within: readonly (number | undefined)[] };

/**
 * Measures a plan once, so that cutting it never walks it again: runs are read
 * by their place in view order, where a run stands before every run within it.
 */
export function measureEnvironmentPlan(plan: readonly PlannedRun[]): MeasuredPlan {
  const runs: MeasuredRun[] = [];
  const recordBytes: number[] = [];
  const runsWithin: (number[] | undefined)[] = [];
  const within: (number | undefined)[] = [];
  const left: { run: PlannedRun; record: number | undefined }[] = [];
  for (let index = plan.length - 1; index >= 0; index -= 1) left.push({ run: plan[index]!, record: undefined });
  for (let at = left.pop(); at !== undefined; at = left.pop()) {
    const { run, record } = at;
    if (record !== undefined) (runsWithin[record] ??= []).push(runs.length);
    within.push(record);
    const firstRecord = recordBytes.length;
    runs.push({ run, firstRecord });
    for (const planned of run.records) {
      recordBytes.push(planned.reduce((bytes, node) => bytes + node.bytes, 0));
      runsWithin.push(undefined);
    }
    for (let place = run.records.length - 1; place >= 0; place -= 1) {
      const planned = run.records[place]!;
      for (let node = planned.length - 1; node >= 0; node -= 1) {
        const inner = planned[node]!.runs;
        for (let index = inner.length - 1; index >= 0; index -= 1) left.push({ run: inner[index]!, record: firstRecord + place });
      }
    }
  }
  // A record's own bytes: its lines, and those of the runs within it too short to be cut. Inner runs first.
  const own = [...recordBytes];
  for (let index = runs.length - 1; index >= 0; index -= 1) {
    const measured = runs[index]!;
    const { run, firstRecord } = measured;
    let upTo = 0;
    const lengths = run.records.map((_record, place) => (upTo += own[firstRecord + place]!));
    const record = within[index];
    if (run.nodes.length >= ENVIRONMENT_VIEW_MIN_RUN_LENGTH) measured.lengths = lengths;
    else if (record !== undefined) own[record]! += upTo;
  }
  return { runs, recordBytes, runsWithin, within };
}
