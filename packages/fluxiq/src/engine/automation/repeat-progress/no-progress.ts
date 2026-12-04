// A do-while loop that goes round without getting anywhere fails its step,
// naming the loop and the pass it reached (lane 3, `run-mvcvzwk1-c1d869e4`), and
// the Flow goes to repair.
//
// A Repeat (`builtin.control.repeat`, `components/automation/control-flow/repeat.ts`)
// takes as many passes as its last step or its author's `most` allows. Lab run
// `run-mvcvzwk1-c1d869e4` (steps 0083 and 0085) repeated a list read and a step
// meant to move the list on, `repeat most: 40`, and the step moved nothing, so
// every pass read the same rows again: forty passes, about 480 s a trial.
//
// What a pass's progress is, and what each loop has already stored and been in,
// is `../progress/`'s to say. This is what comes of it: after
// `AUTOMATION_STUDIO_REPEAT_NO_PROGRESS_LIMIT` passes of one loop in a row made
// none, in this entry of the loop or across the last ones, the Repeat's arrival
// for the next pass fails instead of starting it, with `repeat.no_progress`, and
// the run of the Flow stops there (`../graph-run.ts`), so the Flow goes to
// repair; the task does not end. A pass nothing could be seen of is no progress
// either: a loop the run cannot see move is never left to spin, unless its
// author gave it a number of passes. The failure says which passes got nowhere
// in its `expected` and `actual`, which a trial's feedback carries to the
// builder beside the step (`../../service/candidate-trial/feedback.ts`).
//
// The tolerance is the user's rule (2026-10-02): "if it keeps looping back to
// the same step and not progressing ENOUGH TIMES, it should count as failed".
// Three, as the state-route guard allows three returns without progress: a page
// slow to load what a pass asked for may stand still once or twice and then move
// on. It counts only passes that got nowhere, so a loop that gets somewhere runs
// as many passes as it needs (t1131).

import type { AutomationStudioFlowNode } from "../../../flows/executable/graph/index.ts";
import type { AutomationStudioNodeAttemptTrace } from "../index.ts";
import type { AutomationStudioStepProgress } from "../progress/index.ts";

/**
 * Passes in a row of one loop that made no progress, after which the loop's
 * step fails for repair (header). The build's dry run of a do-while allows as
 * many (`runtime/llm/node-tools/replay/span.ts`), so a Flow is tested by the
 * rule it runs under.
 */
export const AUTOMATION_STUDIO_REPEAT_NO_PROGRESS_LIMIT = 3;

/** The code of a loop that ended because its passes made no progress (header). */
const NO_PROGRESS_CODE = "repeat.no_progress";
const REPEAT_DEFINITION_ID = "builtin.control.repeat";

/**
 * The Repeat's attempt as it stands when this loop's last
 * `AUTOMATION_STUDIO_REPEAT_NO_PROGRESS_LIMIT` passes made no progress (header):
 * failed, with `repeat.no_progress` and which passes they were. Undefined for
 * any other attempt, and for a loop that is getting somewhere.
 */
export function automationStudioRepeatNoProgress(input: {
  node: AutomationStudioFlowNode;
  /** The Repeat's attempt that would begin the next pass. */
  attempt: AutomationStudioNodeAttemptTrace;
  progress: Pick<AutomationStudioStepProgress, "stillPasses">;
}): AutomationStudioNodeAttemptTrace | undefined {
  const { node, attempt } = input;
  const still = input.progress.stillPasses;
  if (node.definitionId !== REPEAT_DEFINITION_ID || attempt.status !== "succeeded" || attempt.route !== "body") return undefined;
  if (still < AUTOMATION_STUDIO_REPEAT_NO_PROGRESS_LIMIT) return undefined;
  const next = passNumber(attempt) ?? still + 1;
  // The loop may have been left and entered again in between, and then its passes are no one run of numbers.
  const passes = next > still ? `Passes ${next - still} to ${next - 1} of this repeat` : `The last ${still} passes of this repeat`;
  const actual = `${passes} stored no new rows and showed nothing this repeat had not already seen, so the loop stopped before pass ${next} instead of doing the same again.`;
  return {
    ...attempt,
    status: "failed",
    route: "failed",
    outputs: { pass: next - 1 },
    message: `The loop made no progress: ${actual}`,
    failure: {
      category: "unexpected_state",
      code: NO_PROGRESS_CODE,
      retryable: false,
      stage: "execution",
      expected: "Each pass of a repeat stores rows no earlier pass stored, or gets somewhere this repeat has not been, so the next pass reads something new.",
      actual
    }
  };
}

function passNumber(attempt: AutomationStudioNodeAttemptTrace): number | undefined {
  const pass = attempt.outputs.pass;
  return typeof pass === "number" && Number.isSafeInteger(pass) && pass >= 1 ? pass : undefined;
}
