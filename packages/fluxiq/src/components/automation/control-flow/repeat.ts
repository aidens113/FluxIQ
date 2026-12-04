// The pass counter at the head of a do-while loop (read-list design,
// section 4).
//
// A draft says `repeat` on a span's first step `while` its last step succeeds:
// read the list, press Next, and again while Next found a page. The assembler
// (`runtime/flow-bootstrap/authoring/draft-routing.ts`) writes that as
//
//   prev -> loop (Merge) -> this node.body -> first ... last
//   last.success -> loop        last.ended -> exit (Merge)        this.done -> exit
//
// so each pass enters here once, and this node numbers its passes. The span's
// last step ends the loop itself, on a route that is not a failure, and never
// comes back here: the list ran out of pages, the condition stopped holding.
// That is how a loop ends. Only an author who wrote `most` -- a count the task
// itself asks for, "the first five pages" -- ends it here, on `done`, and the
// Flow carries on from the exit.
//
// **No default count and no ceiling (t1131).** A loop with no `most` takes as
// many passes as it gets somewhere; it once took 50 by default and at most 500,
// which cut a long list short. A loop that goes round without getting anywhere
// is the one that stops early: the executor fails this node's arrival for the
// next pass once three passes in a row stored no row the loop had not stored and
// reached no state it had not been in (`engine/automation/progress/`), with
// `repeat.no_progress` (`engine/automation/repeat-progress/`), and the Flow goes
// to repair.
//
// The place is kept through `context.iteration`, as For Each keeps its own, so
// a parked run carries it, and the executor gives a pass its steps after one
// that progressed (`engine/automation/iteration-allowance.ts`): they are that
// pass's own, and go back when it ends or the run leaves the loop. The kept
// state's `items` is always empty: `index` is the number of passes begun. A loop left by its last step's
// `ended` keeps that count, so a run that state routing sends back into the
// same loop goes on counting rather than starting over.
import type { RuntimeFailureRecord } from "@fluxiq/contracts/runtime";
import type { AutomationNodeExecutionContext, AutomationNodeExecutionResult } from "../contracts.ts";
import { defineBuiltinNode, numberValue } from "../shared/index.ts";
import { AUTOMATION_STUDIO_MAX_DECLARED_STEPS_PER_PASS } from "./max-declared-steps-per-pass.ts";

export const repeatNode = defineBuiltinNode({
  id: "builtin.control.repeat",
  label: "Repeat",
  description: "Run a section, then run it again while its last step succeeds, or as many passes as its author set.",
  class: "control-flow",
  scope: "routine",
  inputs: [],
  outputs: [
    { id: "body", label: "Each pass", valueType: "any" },
    { id: "done", label: "Most passes reached", valueType: "any" },
    { id: "pass", label: "Pass", valueType: "number" }
  ],
  parameters: [
    {
      id: "most",
      label: "Most passes",
      description: "Only when the task gives a number: the loop ends after this many passes, and the Flow carries on. Unset, the loop runs until its last step ends it.",
      valueType: "number",
      constraints: { minimum: 1, integer: true }
    },
    {
      id: "maxStepsPerIteration",
      label: "Steps per pass",
      description: `How many steps one pass may take with nothing new to show, when the pass before it got somewhere. A pass that gets somewhere needs no number. At most ${AUTOMATION_STUDIO_MAX_DECLARED_STEPS_PER_PASS.toLocaleString("en-US")}.`,
      valueType: "number",
      defaultValue: 50,
      // The executor reads the authored value to grant the steps, before any binding could be resolved.
      allowStateBinding: false,
      constraints: { minimum: 1, maximum: AUTOMATION_STUDIO_MAX_DECLARED_STEPS_PER_PASS, integer: true }
    }
  ],
  icon: "repeat",
  execute: (context) => repeatPass(context)
});

// One arrival: a pass, unless an author's `most` passes have begun.
function repeatPass(context: AutomationNodeExecutionContext): AutomationNodeExecutionResult {
  const { iteration } = context;
  if (!iteration) return failedPass("repeat.iteration_unavailable", "blocked_by_capability_or_policy", "Repeat runs only inside a Flow run, which keeps its count of passes.");
  const begun = iteration.get()?.index ?? 0;
  const most = mostPasses(context);
  if (most === undefined || begun < most) {
    iteration.set({ items: [], index: begun + 1 });
    return { status: "success", route: "body", outputs: { pass: begun + 1 } };
  }
  iteration.set();
  return { status: "success", route: "done", outputs: { pass: begun }, message: `The loop reached its most passes (${most}) and ends here.` };
}

/** The author's `most`, as a whole number of at least one, or nothing when none was written (header). */
function mostPasses(context: AutomationNodeExecutionContext): number | undefined {
  const written = context.parameters.most;
  if (written === undefined || written === null || written === "") return undefined;
  const authored = numberValue(written, Number.NaN);
  return Number.isFinite(authored) ? Math.max(1, Math.floor(authored)) : undefined;
}

function failedPass(code: string, category: RuntimeFailureRecord["category"], message: string): AutomationNodeExecutionResult {
  return { status: "failed", route: "failed", outputs: {}, message, failure: { category, code, retryable: false } };
}
