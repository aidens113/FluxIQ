// What a run's `context` (t1114 I-1, I-2) adds to the attempt's request. This is the one place these reach the
// attempt for every client: the chat's work is a FluxNode run too, its context built by
// `runtime/conversations/fluxnodes/run-request.ts`.
//
// - **The one permission question at start** (`confirmActs: "at_start"`): the spec's act classes are the classes
//   the task declares (`taskActs`), nothing lasting is permitted until the person answers, and the build is held
//   open for the answer as long as the chat holds it (`permissionAskTimeoutMs`). With those classes declared, the
//   caller's scope is held as a limit (its sites, and the classes that may be granted) and grants nothing
//   (`../../answer-first/caller/applied.ts`), so the attempt's start gate asks once, through the person sink, as
//   `person_needed` with need `confirm`; `done` grants. Without it, the spec's scope is the standing grant.
// - **Humanness**: the request's starting value, as the chat's turn passes it. Absent, the service reads the
//   person's stored level for a person caller (`../../person-humanness/`), and a task keeps its own.
// - **What interpreting the request cost** (`interpretationSpend`), carried as the chat carries it.
// - **Data processing** (`processing`), the client's declaration, as the chat passes `taskProcessing`.
//
// **A FluxNode that returns nothing is declared action-only here** (t1134), so its run is not asked to say so
// (`core.set_result_processing`, `process: null`). Only the spec proves it, and all of this must hold:
//   - its declared outputs admit the empty object and nothing else, so no row a run reads could be its answer;
//   - its scope grants a lasting act, so there is something to do: with none, what is left is a question;
//   - its goal names no rows (`automationStudioFlowBootstrapInstructionAsk`, which the result feed reads again over
//     the filled goal, so rows an input asks for still refuse the action-only answer);
//   - the client declared no processing, and the task is the spec's own: a words-keyed task's memory is shared with
//     requests that declare no outputs, and what it keeps is kept for them too.
// Undeclared outputs prove nothing: they return whatever rows were read. Nor do the goal's words alone: that reading
// is of unmistakable words only, so a goal that wants data may name none of them. Such a run still declares.

import type { FluxNodeRunContext as FluxNodeRunRequestContext, FluxNodeSpec } from "@fluxiq/contracts/fluxnode";
import { AUTOMATION_STUDIO_FLOW_BOOTSTRAP_PERMISSION_ASK_TIMEOUT_MS, automationStudioFlowBootstrapInstructionAsk } from "../../../../../runtime/flow-authoring/bootstrap/index.ts";
import { readAutomationStudioFlowTaskProcessing, type AutomationStudioFlowTaskProcessing } from "../../../../../runtime/flow-authoring/draft/index.ts";
import type { AutomationStudioGenerateFlowBootstrapAdaptationInput } from "../../flow-bootstrap-commands/index.ts";
import { fluxNodePermittedConsequences } from "../caller-options.ts";

export type FluxNodeAttemptRequest = Pick<AutomationStudioGenerateFlowBootstrapAdaptationInput, "permittedConsequences" | "taskActs" | "permissionAskTimeoutMs" | "humanness" | "interpretationCostUsd" | "interpretationCalls" | "taskProcessing">;

export function fluxNodeAttemptRequest(spec: Pick<FluxNodeSpec, "scope" | "goal" | "outputs">, context: FluxNodeRunRequestContext | undefined): FluxNodeAttemptRequest {
  const classes = fluxNodePermittedConsequences(spec.scope.acts);
  const atStart = context?.confirmActs === "at_start";
  const processing = context?.processing === undefined ? actionOnly(spec, context) : readAutomationStudioFlowTaskProcessing(context.processing);
  return {
    permittedConsequences: atStart ? [] : classes,
    ...(atStart ? { taskActs: classes, permissionAskTimeoutMs: AUTOMATION_STUDIO_FLOW_BOOTSTRAP_PERMISSION_ASK_TIMEOUT_MS } : {}),
    ...(context?.humanness === undefined ? {} : { humanness: context.humanness }),
    ...(context?.interpretationSpend === undefined ? {} : { interpretationCostUsd: context.interpretationSpend.usd, interpretationCalls: context.interpretationSpend.calls }),
    ...(processing === undefined ? {} : { taskProcessing: processing })
  };
}

/** The action-only declaration of a spec that returns nothing (header); nothing where that is not proven. */
function actionOnly(spec: Pick<FluxNodeSpec, "scope" | "goal" | "outputs">, context: FluxNodeRunRequestContext | undefined): AutomationStudioFlowTaskProcessing | undefined {
  if (context?.taskIdentity === "words" || spec.scope.acts.length === 0 || !admitsOnlyEmptyObject(spec.outputs)) return undefined;
  return automationStudioFlowBootstrapInstructionAsk(spec.goal).records ? undefined : null;
}

/** A closed object type with no property: `{}` is the one value that fits. */
function admitsOnlyEmptyObject(type: FluxNodeSpec["outputs"]): boolean {
  return type?.type === "object" && type.additionalProperties === false && Object.keys(type.properties ?? {}).length === 0;
}
