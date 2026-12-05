import type { JsonObject } from "../../../../../core/index.ts";

/**
 * The inputs a goal is filled with (`fillFluxNodeGoal`): each secret input's value replaced by words
 * that name the input, so the filled goal -- the Flow's instruction, which the model explores on and
 * the Flow keeps -- never holds the secret. They point the model at the binding it writes for any input
 * (`{"$input": <name>}`, `runtime/flow-authoring/draft/binding-forms.ts`, described on the run-node tool),
 * which Core resolves to the secret where the step runs, a call that runs now included
 * (`runtime/run-secrets/`, `runtime/flow-authoring/draft/run-now-bindings.ts`); no step keeps a default for it.
 *
 * **No word that asks for an action.** Core reads no word of the goal as a need for an action (t1144); the
 * goal says what the task needs.
 */
export function fluxNodeSecretGoalInputs(inputs: JsonObject, secretNames: readonly string[]): JsonObject {
  if (!secretNames.length) return inputs;
  const named: JsonObject = { ...inputs };
  for (const name of secretNames) {
    named[name] = `the secret "${name}" (withheld from you: write {"$input": "${name}"} where a step needs it, and Core puts it in when the step runs)`;
  }
  return named;
}
