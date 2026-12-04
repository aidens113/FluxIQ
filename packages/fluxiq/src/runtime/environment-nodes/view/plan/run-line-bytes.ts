import { environmentViewLineBytes } from "./line-bytes.ts";
import type { PlannedRun } from "./planned.ts";
import { environmentViewRunLine } from "./run-line.ts";

/** The bytes of the line a run of which `count` records are shown ends with. */
export function plannedRunLineBytes(run: PlannedRun, count: number): number {
  return environmentViewLineBytes(environmentViewRunLine(run, count).text);
}
