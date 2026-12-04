// The simulated model: a provider that answers each request from what that request shows.
//
// It keeps nothing between calls. Which task a request belongs to is read from the request's goal,
// so two programs running at once are each answered by their own task, and an engine started again
// in the middle of a run goes on where the request says the run is.
//
// How each kind of request is answered:
//
// - A decision (`evidence_tool_decision`): the task's `simulate(request)` answers one decision.
// - A judge's question (`loop_verification` from the answer-first judge): the task's
//   `judge(request)` answers "yes", "no" or "unknown" from the trail and the acts the request shows.
//   A FluxNode with a `check` of its own is never judged, so only a task without one needs a `judge`.
// - A question about standing instructions (`instructionAuthority`): answered "none apply". The
//   harness's FluxNodes carry no instruction that could.
// - Any other kind is a failure that says so. Nothing is answered by guess.
//
// A call costs a fixed, made-up $0.001, so a run's cost counts its calls.

import { askedOf, goalOf } from "./request.mjs";
import { Stuck } from "./decisions.mjs";
import { kindOf } from "./model-calls.mjs";

const USAGE = Object.freeze({ inputTokens: 10, outputTokens: 5, totalTokens: 15, estimatedCostUsd: 0.001 });

/** The provider the host binds in simulated mode, answering for `tasks`, one world's. */
export function simulatedProvider(tasks) {
  return {
    metadata: { provider: "simulated", model: "simulated" },
    estimateCostUsd: () => USAGE.estimatedCostUsd,
    runTask: async (request) => {
      const kind = kindOf(request);
      if (kind === "instruction") return decided("No standing instruction applies.", { kind: "complete", result: { instructed: [] } });
      if (kind !== "decision" && kind !== "judge") throw new Stuck(`The simulated model has no answer for a "${kind}" request. The harness answers decisions, a judge's question and a question about standing instructions; see "Request kinds" in scripts/any-environment/README.md.`);
      const task = taskOf(tasks, request);
      if (kind === "decision") {
        const decision = await task.simulate(request);
        return decided(saying(decision), decision);
      }
      if (typeof task.judge !== "function") throw new Stuck(`The task "${task.name}" was put to the judge and has no judge(request). A FluxNode without a check of its own is judged by the model on every run.`);
      const judged = await task.judge(request);
      const diagnosis = typeof judged === "string" ? { answersRequest: judged } : judged;
      return { response: { kind: "diagnosis", summary: diagnosis.why ?? `Judged: ${diagnosis.answersRequest}.`, diagnosis: { answerRecords: { asked: false }, ...withoutWhy(diagnosis) } }, usage: USAGE };
    }
  };
}

/** The task whose FluxNode's goal the request carries. */
function taskOf(tasks, request) {
  const found = tasks.filter((task) => askedOf(request, task.node) !== undefined);
  if (found.length === 1) return found[0];
  if (found.length === 0) throw new Stuck(`No task of this world has the goal the request carries: "${goalOf(request)}".`);
  throw new Stuck(`The goal "${goalOf(request)}" fits ${found.length} tasks (${found.map((task) => task.name).join(", ")}). Each task of a world needs a goal no other task's could be read as.`);
}

function decided(summary, decision) {
  return { response: { kind: "evidence_tool_decision", summary, decision }, usage: USAGE };
}

/** One plain sentence for the person about what the decision does. */
function saying(decision) {
  if (decision?.kind === "complete") return decision.result?.summary ?? "Done.";
  if (decision?.kind === "amend_draft") return "Tidying the steps before finishing.";
  const node = decision?.input?.node;
  return node ? `Doing the next step: ${node}.` : `Using ${decision?.toolId ?? "a tool"}.`;
}

function withoutWhy(diagnosis) {
  const { why, ...rest } = diagnosis;
  return rest;
}
