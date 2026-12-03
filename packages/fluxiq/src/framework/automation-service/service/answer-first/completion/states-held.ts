// The states a replay found already shown, as the completion check counts them (t1130, `./check.ts`).
//
// A saved step that states the state its press keeps (`ensureState`) is not pressed on a page already in that state:
// the domain reads the control, finds the state shown, and answers `skipped: "already_in_state"`
// (`engine/automation/node-execution/already-in-state.ts`). Nothing lands, so the act record holds nothing
// (`../run-acts/node-answer.ts`), and a task whose only act was that press then held no row, no act and no answer: the
// check refused it as having nothing to judge, before the caller's check or any judge saw it, and the attempt went on to
// ask a model about a task whose state already held.
//
// A state shown is evidence of the result, as a landed act is: it is what the task asked for, read on the page. So each
// step of a replay that reached the Flow's end and was passed over as already in its asked state counts, and the check
// then decides as it would over a landed act (the caller's check, a replay standing on its record, or the judge).
// A replay that stopped short counts nothing, since the run did not do what the Flow does.
//
// **It never decides by itself.** A state the domain misread is refused by whatever checks the result, as any wrong
// result is. So where nothing checks (the judge off and no check of the caller's), a state shown counts for nothing: a
// landed act is taken there unverified, on the press that was made, and here nothing was pressed and nothing looked.
//
// **It proves nothing of the Flow (`statesAlone`).** A trial that starts in the state asked for shows no press working,
// so a yes over such a run is the task's result and never the Flow's one judged whole run
// (`./whole-run.ts`): a Flow never proven by a run that pressed is judged again the next time.

import type { AutomationStudioAnswerFirstReplayRecord } from "./replay-record.ts";

/** How many of the replay's steps found their asked state already shown (header); none where there is no whole replay. */
export function automationStudioAnswerFirstStatesHeld(replay: Pick<AutomationStudioAnswerFirstReplayRecord, "reachedEnd" | "steps"> | undefined): number {
  if (!replay?.reachedEnd) return 0;
  return replay.steps.filter((step) => step.ran === "skipped" && step.skipped === "already_in_state").length;
}
