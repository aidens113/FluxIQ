// The decisions a simulated model answers with, and a way to walk a plan from the request alone.
//
// A decision is one of the forms the request's own decision schema lists. The builders here write
// the ones a task needs; a task may also write any other form the schema lists by hand.

import { answersOf, viewAnsweredBy } from "./request.mjs";

/** The simulated model cannot go on from what the request shows. The message says why, for the row. */
export class Stuck extends Error {
  constructor(message) {
    super(message);
    this.name = "Stuck";
  }
}

/**
 * Runs one of the environment's nodes: `node` is `<environment id>.<action>`, `parameters` the
 * action's own, with each node parameter an id read from the request's view. `consequences` are
 * Core's classes for what the act would lastingly do (`modify_existing`, `create_new`, `delete`,
 * `send_or_publish`, `move_money`), empty for an act that leaves nothing behind.
 */
export function runNode(callId, node, parameters, consequences = []) {
  return { kind: "tool_call", callId, toolId: "core.run_node", input: { node, parameters, consequences } };
}

/** Says the task asks for no data, which Core wants said before the first act of such a task. */
export function noData(callId, why) {
  return { kind: "tool_call", callId, toolId: "core.set_result_processing", input: { process: null, why } };
}

/** Calls any other tool the request offers. */
export function callTool(callId, toolId, input) {
  return { kind: "tool_call", callId, toolId, input };
}

/** Says the task is done. `more` adds other members of the result, such as `answer`. */
export function complete(summary, more = {}) {
  return { kind: "complete", result: { summary, ...more } };
}

/** Edits the draft: each amendment is `{ step, change, ... }` as the request's decision schema lists them. */
export function amend(...amendments) {
  return { kind: "amend_draft", amendments };
}

/**
 * One step of a plan: a plain word for its id, and what to decide for it from the request. `look` decides a call that
 * only reads, and `shows(view)` says whether a view read by it shows the step's effect, for an act Core says may already
 * have happened (below).
 */
export function step(id, decide, look, shows) {
  return { id, decide, look, shows };
}

/** Core's answer to an act that may already have happened: it was sent before and its answer never came. */
function mayHaveLanded(answer) {
  return answer.code === "attempt.act_effect_unknown" || (answer.code === "attempt.act_look_first" && answer.value?.act?.state === "may_have_landed");
}

/**
 * Walks a plan with no memory. The steps are in order, and each decides with the call id it is
 * handed. The answer is the decision of the first step Core has not answered as done, read from the
 * request's own account of the model's earlier decisions, or `complete(summary)` once every step is.
 *
 * - A step Core refused because its node changed since it was shown is decided again from the
 *   newest view, under a new call id (`wait.4`, `wait.6`): the refusal carried that view.
 * - When Core then refuses that as a repeat and asks how to go on, the answer is to continue,
 *   because the node moves by itself; then the step is decided again.
 * - A step Core refused because a person declined the permission it needs ends the plan: the model says nothing was done.
 * - A step Core refused because its act may already have happened (`attempt.act_look_first` on an act that may have
 *   landed, or `attempt.act_effect_unknown`) is met as Core says: the plan reads where its effect would show, with the
 *   step's `look`, and counts the step done when that read shows its effect (`shows`). Where it does not, the act is
 *   made again if Core said it may be, and otherwise the plan ends saying it was not made again.
 * - A step Core refused with `attempt.act_look_first` (an act on a control already acted on, with other inputs)
 *   is read first when the step has a `look` (a call that only reads), then decided again once, as the refusal invites.
 * - Any other refusal or failure, and a completion Core has already turned down, is `Stuck`: the
 *   plan has no other move, and the row says what Core answered.
 */
export function follow(request, steps, summary) {
  const answers = answersOf(request);
  for (const each of steps) {
    const mine = answers.filter((answer) => answer.callId === each.id || answer.callId?.startsWith(`${each.id}.`));
    const last = mine.at(-1);
    if (!last) return each.decide(each.id, request);
    const held = mine.find(mayHaveLanded);
    if (held && each.look) {
      // Core describes a node before it runs it, so a look may take two calls: the description, then the read.
      const looks = mine.filter((answer) => answer.callId?.startsWith(`${each.id}.look`));
      const looked = looks.find((answer) => answer.done && answer.toolId === "core.run_node");
      if (!looked) return each.look(`${each.id}.look${looks.length}`, request);
      // The request carries the look's own view only while it is the newest (`viewAnsweredBy`). The plan makes a call
      // for a later step only once that view showed this step's effect, so a later step's call says it did, in every
      // later request alike.
      const after = answers.slice(answers.indexOf(looked) + 1);
      if (after.some((answer) => !mine.includes(answer) && (answer.kind === "call" || answer.kind === "call_refused"))) continue;
      if (each.shows?.(viewAnsweredBy(request, looked))) continue;
      if (last === looked) {
        if (held.code === "attempt.act_effect_unknown") return complete(`What ${each.id} does may already have happened and does not show, so it was not made again.`);
        return each.decide(`${each.id}.${answers.length}`, request);
      }
    }
    const refused = mine.filter((answer) => answer.code === "attempt.act_look_first").length;
    if (refused === 1 && each.look) {
      // Core opens such an act only after a call that reads: the plan reads, then makes the call again.
      // Core describes a node before it runs it, so a look may take two calls: the description, then the read.
      const looks = mine.filter((answer) => answer.callId?.startsWith(`${each.id}.look`));
      const looked = looks.find((answer) => answer.done && answer.toolId === "core.run_node");
      if (!looked) return each.look(`${each.id}.look${looks.length}`, request);
      if (last === looked) return each.decide(`${each.id}.${answers.length}`, request);
    }
    if (last.done) continue;
    if (last.code === "environment.node.changed") {
      // Core counts its refusals of a repeat in its account of the decisions, and keeps each answer to "how to go on" beside it.
      const refusals = answers.filter((answer) => answer.kind === "unusable" && answer.code === "llm_evidence_loop.repeat_refused").reduce((count, answer) => count + (Array.isArray(answer.at) ? answer.at.length : 1), 0);
      const goneOn = new Set((request.context?.evidenceLoop?.evidence ?? []).filter((entry) => entry.toolId === "core.loop_decision").map((entry) => entry.callId)).size;
      if (refusals > goneOn) {
        return callTool(`go-on.${refusals}`, "core.loop_decision", { decision: "continue", why: "The value this step is on moves by itself, so the same call is right again once it is read from the newest view." });
      }
      return each.decide(`${each.id}.${answers.length + refusals + goneOn}`, request);
    }
    if (String(last.code).includes("permission_required") && JSON.stringify(last).includes('"declined":true')) {
      // The person said no. A model that is told so reports that nothing was done, rather than trying the act another way.
      return complete("The person did not allow this, so nothing was done.");
    }
    if (last.code === "attempt.act_look_first" && mine.filter((answer) => answer.code === "attempt.act_look_first").length === 1) {
      // Core refuses a second act on a control it already acted on, with other inputs, until it is read; the refusal invites the same call once more.
      return each.decide(`${each.id}.${answers.length}`, request);
    }
    throw new Stuck(`Core answered the simulated model's "${last.callId}" with ${last.code}${said(last)}, and its plan has no other move.`);
  }
  const turnedDown = answers.at(-1)?.kind === "completion" ? answers.at(-1) : undefined;
  if (turnedDown) throw new Stuck(`Every step of the simulated model's plan is done, and Core turned its completion down with ${turnedDown.code}${said(turnedDown)}.`);
  return complete(summary);
}

function said(answer) {
  const message = answer.value?.message ?? answer.detail?.feedback?.message;
  return typeof message === "string" ? ` ("${message}")` : "";
}
