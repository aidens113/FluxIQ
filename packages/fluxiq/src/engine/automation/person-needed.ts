// A run's node that meets something only a person can get past -- a robot
// check, in the web domain's words -- asks the person instead of failing.
//
// **What triggers it.** An attempt that failed with failure category
// `user_intervention_required` and raised no ask of its own. The domain has
// said "a person has to do this", and neither a retry nor a model repair can
// do it for them, so the recovery ladder has nothing to offer. Before this, the
// run went down the ladder anyway and ended `failed`, and nobody was asked.
//
// **What happens instead.** The executor raises Core's one person-needed ask
// (`parking/person-needed-ask.ts`) as though the attempt had raised it, and its
// ordinary parking carries it: held open in place when the port can, parked
// durably when it cannot. Continue judges the step on the page the person left
// (`person-cleared.ts`): a step whose act was not made runs again, one whose
// effect the page shows gone runs again, a lasting act nothing settles is held,
// and otherwise the run resumes down the node's `success` route and the next
// node reads the page fresh. Stop goes down `failed`, and a Flow with no failed
// route of its own ends there with an ending that says a person was needed
// (`automationStudioPersonNeededEnding`). Nobody having answered takes no route
// (t1131 finding 16): the ask carries no deadline, and a wait in place that ends
// without an answer parks the run where it stands (`step-loop/ask-or-park.ts`).
//
// **Only with a port.** An unbound run has nobody to ask, so it fails as it
// always did rather than parking on a question nobody will ever see.
//
// **Bounded by a check that stays, never by checks a person cleared.** A check
// that is still there after Continue fails the next node again and asks again.
// Past `AUTOMATION_STUDIO_PERSON_NEEDED_ASKS_PER_RUN` asks in a row, with no step
// succeeding between them, the run stops asking and ends, because a loop that
// keeps knocking on the same check is the thing the ask exists to replace. A
// step that succeeds after Continue shows the person got past it, and the count
// starts again. It used to count every ask of the run, so a Flow that pages
// through a site raising a fresh check every few loads ended on its fourth,
// cleared or not, saying "the check was still there", and the attempt then ran
// the Flow again from its first step (`run-mwa19obz-abd5d558`).

import { randomUUID } from "node:crypto";
import type { AutomationStudioFlowNode } from "../../flows/executable/graph/index.ts";
import { AUTOMATION_STUDIO_PERSON_NEEDED_CONTROL_KIND, automationStudioAskEffect, automationStudioAskInEffects, automationStudioPersonNeededAskDraft, type AutomationStudioAsk } from "../../runtime/parking/index.ts";
import type { AutomationStudioNodeAttemptTrace } from "./contracts.ts";

/** The failure category a domain reports when only a person can go on. */
const PERSON_NEEDED_CATEGORY = "user_intervention_required";

/** The route Continue settles the ask down: the ask's `granted` route (`runtime/parking/person-needed-ask.ts`). */
const PERSON_CLEARED_ROUTE = "success";

/** How many times in a row, with no step succeeding between, one run asks a person before it stops asking and ends. */
export const AUTOMATION_STUDIO_PERSON_NEEDED_ASKS_PER_RUN = 3;

/** What the executor does about one failed attempt, as far as a person is concerned. */
export type AutomationStudioPersonNeededStep =
  /** Nothing: the attempt did not need a person, raised its own ask, or nobody can be asked. */
  | { kind: "none" }
  /** Ask the person, with this ask, through the run's ordinary parking. */
  | { kind: "ask"; ask: AutomationStudioAsk }
  /** The run has asked as often as it may; end it with this message, without the ladder. */
  | { kind: "exhausted"; message: string };

/** Whether this attempt failed because only a person can go on. */
export function automationStudioAttemptNeedsPerson(attempt: AutomationStudioNodeAttemptTrace): boolean {
  return attempt.status === "failed" && attempt.failure?.category === PERSON_NEEDED_CATEGORY;
}

/** Whether an ask is the person-needed one, read from its marker rather than its words. */
export function automationStudioIsPersonNeededAsk(ask: Pick<AutomationStudioAsk, "control"> | undefined): boolean {
  return ask?.control?.kind === AUTOMATION_STUDIO_PERSON_NEEDED_CONTROL_KIND;
}

/**
 * Decides, for an attempt that has just been recorded, whether the run asks a
 * person. `attempts` is the run's attempts so far, the seed's included, so the
 * bound holds across a durable park and resume.
 */
export function automationStudioPersonNeededStep(input: {
  attempt: AutomationStudioNodeAttemptTrace;
  node: AutomationStudioFlowNode;
  attempts: readonly AutomationStudioNodeAttemptTrace[];
  /** An ask the attempt raised itself. It is the attempt's question, and none is added. */
  raised: AutomationStudioAsk | undefined;
  /** Whether a parking port is bound, which is whether anybody can be asked. */
  parkingBound: boolean;
}): AutomationStudioPersonNeededStep {
  if (input.raised || !input.parkingBound || !automationStudioAttemptNeedsPerson(input.attempt)) return { kind: "none" };
  const asked = askedInARow(input.attempts);
  if (asked >= AUTOMATION_STUDIO_PERSON_NEEDED_ASKS_PER_RUN) {
    return { kind: "exhausted", message: endingMessage(input.node, input.attempt, `a person was asked ${asked} times and the check was still there`) };
  }
  // Attempts are unique only within a run; conversations store asks across runs.
  const askId = `person-needed.${randomUUID()}`;
  const ask = automationStudioAskInEffects([automationStudioAskEffect(automationStudioPersonNeededAskDraft({ askId }))], {
    askId,
    stage: "execution",
    nodeId: input.node.id,
    definitionId: input.node.definitionId,
    attemptId: input.attempt.attemptId
  });
  return ask ? { kind: "ask", ask } : { kind: "none" };
}

/**
 * The run's ending when a person-needed ask was settled down a route the Flow
 * has no edge for: the person pressed Stop, or nobody answered.
 *
 * Nothing when the node's latest attempt did not settle a person-needed ask
 * down `route`. It is read from the attempts rather than handed over by the
 * caller, because a durably parked run reaches this from a resume, where the
 * only record of the ask is the one its attempt carries.
 *
 * The attempt keeps its own failure record, category and code unchanged, and it
 * is the last attempt of the run, so whatever reads a run's failure off its
 * attempts still reads `user_intervention_required`; the message says it again
 * in words, and says what the person did.
 *
 * **Continue is never an ending.** It settles the ask down `success`, and a
 * node with no `success` edge is a frame's last step, whose end decides how the
 * frame ends. Until t972 Continue matched here too, as an answered ask down the
 * route asked about, and was told as "the person pressed Stop": a saved Flow
 * whose last step met a check the person then cleared ended failed. In live run
 * `run-mwoq9g4l-dbd69bd6` the replays of attempts 2 and 3 met the traffic screen
 * at their last step, a next page, the person cleared it, and each run stopped
 * there as though they had pressed Stop, so the attempt went back to the model
 * to repair a Flow that had done its work.
 */
export function automationStudioPersonNeededEnding(
  attempts: readonly AutomationStudioNodeAttemptTrace[],
  node: AutomationStudioFlowNode,
  route: string
): string | undefined {
  const attempt = latestAttemptOf(attempts, node.id);
  const ask = attempt?.ask;
  if (!attempt || !ask?.personNeeded || ask.route !== route) return undefined;
  if (ask.status === "answered" && ask.route === PERSON_CLEARED_ROUTE) return undefined;
  if (ask.status === "expired") return endingMessage(node, attempt, "nobody answered in time");
  if (ask.status === "answered") return endingMessage(node, attempt, "the person pressed Stop");
  return undefined;
}

/** Person-needed asks since the run's last step that succeeded: a check nobody is getting past (header). */
function askedInARow(attempts: readonly AutomationStudioNodeAttemptTrace[]): number {
  let asked = 0;
  for (let index = attempts.length - 1; index >= 0; index -= 1) {
    const attempt = attempts[index]!;
    if (attempt.status === "succeeded") break;
    if (attempt.ask?.personNeeded === true) asked += 1;
  }
  return asked;
}

function latestAttemptOf(attempts: readonly AutomationStudioNodeAttemptTrace[], nodeId: string): AutomationStudioNodeAttemptTrace | undefined {
  for (let index = attempts.length - 1; index >= 0; index -= 1) {
    if (attempts[index]!.nodeId === nodeId) return attempts[index];
  }
  return undefined;
}

function endingMessage(node: AutomationStudioFlowNode, attempt: AutomationStudioNodeAttemptTrace, what: string): string {
  const step = node.label?.trim() ? `"${node.label.trim()}"` : node.id;
  const code = attempt.failure?.code ? ` (${PERSON_NEEDED_CATEGORY}, ${attempt.failure.code})` : ` (${PERSON_NEEDED_CATEGORY})`;
  return `Run stopped: a person was needed at step ${step} to complete a check on the page${code}, and ${what}.`;
}
