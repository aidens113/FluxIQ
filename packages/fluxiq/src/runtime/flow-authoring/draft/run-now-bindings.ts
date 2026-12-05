// The bindings of a call that runs now: what the call is sent, and what its step keeps (t1144).
//
// **Why a call that runs now may hold a binding.** A step's value comes from
// somewhere: the person's input, or what an earlier step answered. The step is
// learned from the call that ran, so where the value came from has to be said
// in that call, by the model that used it. Said nowhere, a step keeps the
// first run's value, and the only way left to find its source is to look for an
// input or an earlier answer equal to it, which a value read off the target can
// equal by chance (a stage's 45 that is also the person's 45 microlitres, WD-3).
// A call that only runs concrete values also makes a value copied from a
// lookup's answer the first run's constant for ever (WD-4).
//
// **What it is sent, and what it keeps.** Each form is translated as a written
// step's is (`./binding-forms.ts`), then resolved against this run: an input
// to the run's value (a secret to the run's secret, `../../run-secrets/`), an
// earlier step's output to what that step really answered in this run
// (`context.outputsOf`). The call is sent the values; its step keeps the
// bindings, so the Flow does the same with the next run's input and the next
// lookup's answer.
//
// **Refused, never guessed.** A row exists only in a repeat's pass, so a call
// that runs now cannot be given one (`row_needs_write`: write the step, or run
// it with the value and bind it). A stored state binding of any other kind names
// nothing this run holds (`malformed`). A binding that resolves to nothing -- an
// earlier step that answered no such field, an input this run was not given --
// is `unresolved`, by its parameter's path, and nothing is sent.

import type { JsonObject, JsonValue } from "../../../core/index.ts";
import { isAutomationNodeParameterStateBinding, resolveAutomationNodeParameterValues, type AutomationNodeParameterStateBinding } from "../../../framework/automation-service/nodes/index.ts";
import {
  AUTOMATION_STUDIO_FLOW_DRAFT_INPUT_NAME,
  automationStudioFlowDraftStepOutputsState,
  automationStudioFlowDraftStoredBindingKind,
  automationStudioFlowDraftTranslateBindings,
  type AutomationStudioFlowDraftBindingContext,
  type AutomationStudioFlowDraftBindingRefusal
} from "./binding-forms.ts";

/** How deep a value is searched: as far as the executor resolves a binding. */
const MAXIMUM_DEPTH = 16;

/** What a call that runs now is sent (`sent`) and what its step keeps (`bound`), or why it cannot run now. */
export type AutomationStudioFlowDraftRunNowBindings =
  | { sent: JsonObject; bound: JsonObject }
  | { refused: AutomationStudioFlowDraftBindingRefusal[] };

/** The parameters of a call that runs now, resolved against this run, beside the bindings its step keeps (header). */
export function automationStudioFlowDraftRunNowBindings(parameters: JsonObject, context?: AutomationStudioFlowDraftBindingContext): AutomationStudioFlowDraftRunNowBindings {
  const translated = automationStudioFlowDraftTranslateBindings(parameters, context);
  if (translated.refused.length) return { refused: translated.refused };
  const bindings: { path: string; binding: AutomationNodeParameterStateBinding }[] = [];
  collect(translated.parameters, [], bindings, 0);
  const refused: AutomationStudioFlowDraftBindingRefusal[] = [];
  const steps = new Map<string, JsonObject>();
  for (const { path, binding } of bindings) {
    const kind = automationStudioFlowDraftStoredBindingKind(binding);
    if (kind?.kind === "row") refused.push({ path, reason: "row_needs_write" });
    else if (kind?.kind === "step") {
      const produced = context?.outputsOf?.(kind.step);
      if (produced !== undefined) steps.set(kind.step, produced);
    } else if (kind === undefined && !isSecretInput(binding, context)) refused.push({ path, reason: "malformed" });
  }
  if (refused.length) return { refused };
  const state: Record<string, JsonValue> = { ...(context?.inputs ?? {}), ...automationStudioFlowDraftStepOutputsState(steps) };
  // Each binding alone, so an unresolved one is named by where it sits in the parameters, not by the state path it read.
  for (const { path, binding } of bindings) {
    if (resolveAutomationNodeParameterValues({ value: binding as unknown as JsonValue }, state).missingPaths.length) refused.push({ path, reason: "unresolved" });
  }
  if (refused.length) return { refused };
  return { sent: resolveAutomationNodeParameterValues(translated.parameters, state).values, bound: translated.parameters };
}

/** A secret input's binding: its name alone, no default (`./binding-forms.ts`). */
function isSecretInput(binding: AutomationNodeParameterStateBinding, context: AutomationStudioFlowDraftBindingContext | undefined): boolean {
  const { path, fallback } = binding.$state;
  return fallback === undefined && AUTOMATION_STUDIO_FLOW_DRAFT_INPUT_NAME.test(path) && context?.secrets?.has(path) === true;
}

function collect(value: JsonValue, path: string[], found: { path: string; binding: AutomationNodeParameterStateBinding }[], depth: number): void {
  if (depth > MAXIMUM_DEPTH || value === null || typeof value !== "object") return;
  if (isAutomationNodeParameterStateBinding(value)) {
    found.push({ path: path.join("."), binding: value });
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => collect(item, [...path, String(index)], found, depth + 1));
    return;
  }
  for (const [key, item] of Object.entries(value)) collect(item, [...path, key], found, depth + 1);
}
