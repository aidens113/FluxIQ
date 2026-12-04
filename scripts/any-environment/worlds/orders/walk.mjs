// A plan walked with no memory, for worlds where an act can fail and be right to make again, where
// an answer can be lost, and where a step is not a call (an edit of the draft).
//
// It is `follow` of `../../lib/decisions.mjs` with two more things a step may say:
//
//   notDone(last, request)   what a call Core did not answer as done means, decided from the request
//                            alone: "again" (make the same act again, read from the newest view),
//                            "done" (the request shows the act landed, so go on), or nothing (stuck).
//   done(request, answers)   for a step that is not a call: whether the request shows it done.
//
// Like `follow`, it answers "continue" when Core refuses the same call as a repeat and asks how to go
// on, and it is `Stuck`, with what Core answered, where the plan has no honest move.

import { Stuck, callTool, complete } from "../../lib/decisions.mjs";
import { answersOf } from "../../lib/request.mjs";

/**
 * One step that is a call: a plain word for its id, what to decide for it, and what an answer that is not "done" means.
 * `look` decides a call that only reads, for a step Core refuses with `attempt.act_look_first` (an act on a control already
 * acted on, with other inputs): Core opens such an act after a call that reads, so the plan reads and then makes the call again.
 * `shown(request)` says whether the request's own view already shows the act done: a model that sees its act there does not make it again,
 * whatever it did or did not get as an answer (a run that was carried on from earlier work, or an answer that was lost).
 */
export function act(id, decide, notDone, look, shown) {
  return { id, decide, notDone, look, shown };
}

/** One step that is not a call. `done(request, answers)` says whether the request shows it done. */
export function edit(id, decide, done) {
  return { id, decide, done };
}

export function walk(request, steps, summary) {
  const answers = answersOf(request);
  // Core counts its refusals of a repeat in its account of the decisions, and keeps each answer to "how to go on" beside it.
  const refusals = answers.filter((answer) => answer.kind === "unusable" && answer.code === "llm_evidence_loop.repeat_refused").reduce((count, answer) => count + (Array.isArray(answer.at) ? answer.at.length : 1), 0);
  const goneOn = new Set((request.context?.evidenceLoop?.evidence ?? []).filter((entry) => entry.toolId === "core.loop_decision").map((entry) => entry.callId)).size;
  const again = (each, why) => {
    // A simulated model that has been told "go on" five times and is refused the same call each time has no other move: the row says so, rather than the run going on for ever.
    if (refusals >= 5) throw new Stuck(`Core refused the simulated model's "${each.id}" as a repeat ${refusals} times, each time after the model was told it could go on ("continue"), and its plan has no other move.`);
    if (refusals > goneOn) return callTool(`go-on.${refusals}`, "core.loop_decision", { decision: "continue", why });
    return each.decide(`${each.id}.${answers.length + refusals + goneOn}`, request);
  };

  for (const each of steps) {
    if (each.done) {
      if (each.done(request, answers)) continue;
      return each.decide(each.id, request);
    }
    if (each.shown?.(request)) continue;
    const mine = answers.filter((answer) => answer.callId === each.id || answer.callId?.startsWith(`${each.id}.`));
    const last = mine.at(-1);
    if (!last) return each.decide(each.id, request);
    if (each.look && mine.filter((answer) => answer.code === "attempt.act_look_first").length === 1) {
      const looked = mine.find((answer) => answer.callId === `${each.id}.look`);
      if (!looked) return each.look(`${each.id}.look`, request);
      if (last === looked) return each.decide(`${each.id}.${answers.length}`, request);
    }
    if (last.done) continue;
    if (last.code === "environment.node.changed") return again(each, "What this step is on reads differently now, so the same call is right again once it is read from the newest view.");
    // `notDone` may say "look": the answer was an unknown outcome, which only a call that reads settles, so the plan reads
    // (under its own id, so that its answer is not taken for the step's) and is then asked again, with `looked` true.
    const looked = answers.some((answer) => answer.callId === `${each.id}-look`);
    const means = each.notDone?.(last, request, { looked });
    if (means === "look" && each.look) return each.look(`${each.id}-look`, request);
    if (means === "done") continue;
    if (means === "again") return again(each, "The act said it did nothing and that it can be made again, so the same call is right again.");
    throw new Stuck(`Core answered the simulated model's "${last.callId}" with ${last.kind} ${last.code}${said(last)}, and its plan has no other move.`);
  }
  const turnedDown = answers.at(-1)?.kind === "completion" ? answers.at(-1) : undefined;
  if (turnedDown) throw new Stuck(`Every step of the simulated model's plan is done, and Core turned its completion down with ${turnedDown.code}${said(turnedDown)}.`);
  return complete(summary);
}

/** What Core said beside a code, when it said anything, for a `Stuck` or a `notDone`. */
export function said(answer) {
  const words = [answer.value?.message, answer.value?.error?.message, answer.detail?.feedback?.message, typeof answer.value?.error === "string" ? answer.value.error : undefined].filter((each) => typeof each === "string");
  if (words.length > 0) return ` ("${words.join(" / ")}")`;
  return answer.value === undefined ? "" : ` (${JSON.stringify(answer.value).slice(0, 600)})`;
}
