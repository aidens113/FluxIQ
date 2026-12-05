// The step a saved Flow broke at leaves the Flow once this attempt did its work another way and put
// that in the Flow (the hand fix). Applied once, at the ending, before anything is saved
// (`../attempt/ending.ts`), so the draft, the task's Flow and any proposal made from it hold the fix and not
// the broken step.
//
// **The failure this closes.** A saved Flow's run stopped at a step whose control the site had
// renamed. The model was told to write the changed step, drop the old one and run forward; it pressed
// the renamed control by hand instead, with `add`, and the result was judged achieved. The draft then
// held both presses, the broken one where it always stood and the fix after it, so every later
// attempt ran into the broken step first and stopped there while the site stayed as it was.
//
// **What stands in for it.** The saved step the run stopped at (`failing`), still in the Flow, never
// passed by a forward run since, and not a repeat; and the first step after it in the Flow that this
// attempt made (its id is none of the saved steps'), that runs the same node through the same tool with
// the same effect, stands for nothing else and carries no routing of its own. The same node changed is
// what a rerun of the step is, and a rerun already takes the place of the step it replaces
// (`runtime/llm/evidence-loop/rerun/replacement.ts`): the stand-in is handed to that, so it takes the
// broken step's place, its acts, its places on the route, its routing and the node it stood for, and
// the broken step stays listed at the end as the receipt of what was replaced.
//
// **The way there comes with it.** Any step this attempt made and put in the Flow between the broken
// step and its stand-in was done live, from the page the run left, on the way to the stand-in, so it
// moves with the stand-in, in its order, to where the broken step stood. A saved step between the two
// keeps its place after them, as it stood after the broken step.
//
// **The steps after it, done by hand too.** Where the attempt went on by hand from the stand-in rather
// than running the rest of the Flow, each saved step after the broken one that it did again, in the
// same order, is stood in for the same way by the next such step it made: the Flow does the rest once,
// as the attempt did it, and never the saved steps and then the steps that did them again. Each
// saved step a forward run got through since stays, and the first saved step done by hand by no step
// ends the stand-ins there.
//
// **A Flow cut off with nothing said of how far it got** (`progressUnknown`, `../carry-on/left-at.ts`):
// its stop is its first saved step, which may well have run. What the attempt did by hand from there is
// read as the end of the Flow done again: the longest run of saved steps, up to the Flow's last, that
// the steps made by hand did again in order is stood in for, and the steps before it keep their places.
// In the engine-restart situation (t1142), a Flow that switched a boost on, waited, read and switched it
// off was cut off after the switch; the carried-on attempt waited, read and switched it off by hand, and
// the draft kept both halves, so the Flow waited again with the boost off.
//
// **A repeat is not stood in for.** It does its act to every row of a list; one step made by hand does
// it to one row, so it is no replacement and the Flow is left as the model left it.
//
// **Nothing changes unless every drop holds.** The work is done on copies, and kept only where each
// stood-in step really left the Flow: a drop the draft's own checks put back leaves the steps as they were.

import { automationStudioFlowDraftStepCopy, automationStudioFlowDraftStepId, automationStudioFlowDraftStepIsProposed, type AutomationStudioFlowDraftStep } from "../../../../../runtime/flow-authoring/draft/index.ts";
import { automationStudioLlmEvidenceRerunReplaced } from "../../../../../runtime/llm/evidence-loop/index.ts";
import type { AutomationStudioAnswerFirstFlowRunOutcome } from "./outcome.ts";

type Step = AutomationStudioFlowDraftStep;

/** What the stand-in reads of an attempt, and the steps it changes. */
export type AutomationStudioAnswerFirstStandInRun = {
  /** The saved Flow's run, where one was tried; `progressUnknown` where it was cut off and nothing says how far it got (header). */
  flowRun?: { outcome: AutomationStudioAnswerFirstFlowRunOutcome; wentOut: boolean; progressUnknown?: boolean | undefined } | undefined;
  /** The saved steps the attempt started from, which the run's positions name. */
  startedWith: readonly Step[];
  /** The draft as the attempt ends: replaced, never edited in place, where a stand-in is found. */
  steps: Step[];
  /** The ids of the steps a forward run passed in this attempt. */
  forwardPassed: ReadonlySet<string>;
};

/** Puts each stand-in in the place of the saved step it stands for on `run.steps` (header). Says whether it did. */
export function automationStudioAnswerFirstStandIn(run: AutomationStudioAnswerFirstStandInRun): boolean {
  const outcome = run.flowRun?.wentOut ? run.flowRun.outcome : undefined;
  const failing = outcome?.kind === "ran" && !outcome.reachedEnd ? outcome.failing : undefined;
  if (!failing) return false;
  const savedIds = new Set(run.startedWith.map(automationStudioFlowDraftStepId));
  const brokeAt = run.startedWith.find((step) => step.position === failing.position);
  if (!brokeAt) return false;
  const steps = run.steps.map((step) => automationStudioFlowDraftStepCopy(step));
  const broken = steps.find((step) => automationStudioFlowDraftStepId(step) === automationStudioFlowDraftStepId(brokeAt));
  if (!broken) return false;
  const idOf = automationStudioFlowDraftStepId;
  const standsForOne = (step: Step): boolean => savedIds.has(idOf(step)) && automationStudioFlowDraftStepIsProposed(step) && step.replacedBy === undefined && step.routing?.kind !== "repeat" && !run.forwardPassed.has(idOf(step));
  const madeHere = (step: Step): boolean => !savedIds.has(idOf(step)) && automationStudioFlowDraftStepIsProposed(step);
  const from = steps.indexOf(broken);
  const saved = steps.slice(from).filter(standsForOne);
  const hands = steps.slice(from + 1).filter((step) => madeHere(step) && step.standsFor === undefined && step.routing === undefined);
  const pairs = run.flowRun?.progressUnknown === true ? tailPairs(saved, hands) : standsForOne(broken) ? leadPairs(saved, hands) : [];
  if (pairs.length === 0 || (run.flowRun?.progressUnknown !== true && pairs[0]![0] !== broken)) return false;
  let ordered = steps;
  let wayFrom = from;
  for (const [savedStep, standIn] of pairs) {
    // The way there: made here, in the Flow, between the last stand-in (or the broken step) and this one, in the order the draft held them.
    const way = steps.slice(wayFrom + 1, steps.indexOf(standIn)).filter((step) => madeHere(step) && !pairs.some(([, hand]) => hand === step));
    wayFrom = steps.indexOf(standIn);
    ordered = ordered.filter((step) => step !== standIn && !way.includes(step));
    ordered.splice(ordered.indexOf(savedStep), 0, ...way);
    ordered.push(standIn);
    ordered.forEach((step, index) => { step.position = index + 1; });
    automationStudioLlmEvidenceRerunReplaced(ordered, savedStep);
    if (savedStep.disposition === "kept" || standIn.disposition !== "kept") return false;
  }
  run.steps = ordered;
  return true;
}

/** Whether `hand` does what `saved` does: the same node, through the same tool, with the same effect. */
function sameStep(saved: Step, hand: Step): boolean {
  return hand.actionId === saved.actionId && hand.toolId === saved.toolId && hand.effect === saved.effect;
}

/** Each of `saved`, in order from the first, with the next step of `hands` that does it, up to the first none does. */
function leadPairs(saved: readonly Step[], hands: readonly Step[]): [Step, Step][] {
  const pairs: [Step, Step][] = [];
  let next = 0;
  for (const step of saved) {
    const at = hands.findIndex((hand, index) => index >= next && sameStep(step, hand));
    if (at < 0) break;
    pairs.push([step, hands[at]!]);
    next = at + 1;
  }
  return pairs;
}

/** The longest run of `saved` up to its last that `hands` does again in order, each with the step that does it (header). */
function tailPairs(saved: readonly Step[], hands: readonly Step[]): [Step, Step][] {
  for (let length = saved.length; length > 0; length -= 1) {
    const pairs = leadPairs(saved.slice(saved.length - length), hands);
    if (pairs.length === length) return pairs;
  }
  return [];
}
