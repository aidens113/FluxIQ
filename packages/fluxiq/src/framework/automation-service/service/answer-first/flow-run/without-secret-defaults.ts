// A saved Flow's steps with no default for a secret input (fluxnode-plan N2, W3).
//
// **A step's binding is what its call said, never an equal value (t1144).** This module once bound
// every fixed value equal to one of the attempt's input values to that input. Equality cannot tell
// the person's 45 from a 45 the model read off the target (a stage's y that a replay with 18.5 then
// moved, WD-3), nor bind a value copied from an earlier step's answer to that step (WD-4), and it
// rewrote a saved target's identity record whose shown attributes equalled an input (WD-1). The model
// now writes where each value came from in the call itself, whether that call runs now or is written
// (`{"$input": <name>}`, `{"$step": n, ...}`; `runtime/flow-authoring/draft/run-now-bindings.ts`), and
// a fixed value is the step's own: nothing here makes one a binding.
//
// **What is left is a secret's default** (`runtime/run-secrets/`; a FluxNode's `format: "secret"`). A
// secret travels beside the run, never among its inputs, and the model never sees it, so a written step
// bound to one holds a stand-in test value as its default. A binding to a secret's name, or with a
// secret's value as its default, loses that default here, so the saved Flow, its export and its pinned
// copies never hold one. A run with no value for it then has nothing to type, which fails the step
// rather than typing a remembered secret. Nothing else changes, and a step with no such binding comes
// back as it was.

import type { JsonObject, JsonValue } from "../../../../../core/index.ts";
import { automationStudioRunSecrets } from "../../../../../runtime/run-secrets/index.ts";
import type { AutomationStudioFlowDraftStep } from "../../../../../runtime/flow-authoring/draft/index.ts";
import { automationNodeStateBinding, isAutomationNodeParameterStateBinding, type AutomationNodeParameterStateBinding } from "../../../nodes/index.ts";

/** As deep as the executor resolves a binding. */
const MOST_DEPTH = 16;

type Secrets = { names: ReadonlySet<string>; values: ReadonlySet<string> };

/** The steps with every binding to a secret input, or holding a secret as its default, left without a default (header). */
export function automationStudioAnswerFirstWithoutSecretDefaults(steps: readonly AutomationStudioFlowDraftStep[]): AutomationStudioFlowDraftStep[] {
  const held = automationStudioRunSecrets() ?? {};
  const secrets: Secrets = { names: new Set(Object.keys(held)), values: new Set(Object.values(held).filter((value) => value !== "")) };
  if (secrets.names.size === 0) return [...steps];
  return steps.map((step) => {
    const input = withoutDefaults(step.input, secrets, 0) as JsonObject;
    const ranWith = step.ranWith === undefined ? undefined : withoutDefaults(step.ranWith, secrets, 0) as JsonObject;
    if (input === step.input && ranWith === step.ranWith) return step;
    return { ...step, input, ...(ranWith === undefined ? {} : { ranWith }) };
  });
}

function withoutDefaults(value: JsonValue, secrets: Secrets, depth: number): JsonValue {
  if (depth > MOST_DEPTH || value === null || typeof value !== "object") return value;
  if (isAutomationNodeParameterStateBinding(value)) return withoutSecretFallback(value, secrets);
  let changed = false;
  if (Array.isArray(value)) {
    const items = value.map((item) => {
      const next = withoutDefaults(item, secrets, depth + 1);
      if (next !== item) changed = true;
      return next;
    });
    return changed ? items : value;
  }
  const record: JsonObject = {};
  for (const [key, item] of Object.entries(value)) {
    const next = withoutDefaults(item, secrets, depth + 1);
    if (next !== item) changed = true;
    record[key] = next;
  }
  return changed ? record : value;
}

/** A binding to a secret input, or with a secret as its default, without that default; any other binding as it is. */
function withoutSecretFallback(value: AutomationNodeParameterStateBinding, secrets: Secrets): JsonValue {
  const { path, fallback } = value.$state;
  if (fallback === undefined) return value as unknown as JsonValue;
  const secret = secrets.names.has(path) || (typeof fallback === "string" && secrets.values.has(fallback));
  return (secret ? automationNodeStateBinding(path) : value) as unknown as JsonValue;
}
