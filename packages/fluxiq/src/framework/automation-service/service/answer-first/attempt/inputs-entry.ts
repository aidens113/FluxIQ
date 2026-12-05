// What the model is told of the run's inputs: each by its name, beside this run's value (t1144).
//
// The goal the model reads has the run's values written into it (`fillFluxNodeGoal`), so a value the
// person gave reads like any other number or word, and the model could not say which input it was. A
// step that types it then keeps this run's value, unless something guesses the input back from the
// value: equality, which cannot tell the person's 45 from a 45 read off the target (WD-3). So the model
// is shown the inputs by name, and binds a step to one where it uses it, `{"$input": <name>}`, whether
// the call runs now or is written (`runtime/flow-authoring/draft/run-now-bindings.ts`): Core puts in
// this run's value, and a later run puts in its own.
//
// One Core entry, the same on every request of the attempt, so each request stays a byte prefix of the
// next (`./decide.ts`). A secret input is named and never valued (`runtime/run-secrets/`): it is bound
// by name the same way. No entry where the run has no inputs.

import type { JsonObject, JsonValue } from "../../../../../core/index.ts";

/** The entry's call and tool id: Core's own. */
const INPUTS_TOOL_ID = "core.inputs";

/** What the entry tells the model to do with the inputs. Core's words only: a value, an input, a step. */
const USE = "The values this run was given, by input name. Where a step uses one, write {\"$input\": \"<name>\"} in its place, "
  + "in a call that runs now or one you write: Core puts in this run's value, and a later run puts in its own. "
  + "A secret's value is withheld from you: bind it by its name the same way. A value you read, or that an earlier step answered, is not an input; "
  + "a value an earlier step answered is bound to that step ({\"$step\": <n>, ...}), and a value you read off what is in front of you is written as it is.";

/** The entry naming the run's inputs (header), or nothing when it has none. */
export function automationStudioAnswerFirstInputsEntry(inputs: Readonly<Record<string, JsonValue>> | undefined, secretNames: readonly string[]): { callId: string; toolId: string; value: JsonObject } | undefined {
  const given = Object.entries(inputs ?? {}).filter(([name]) => !secretNames.includes(name));
  if (!given.length && !secretNames.length) return undefined;
  return {
    callId: INPUTS_TOOL_ID,
    toolId: INPUTS_TOOL_ID,
    value: {
      inputs: Object.fromEntries(given.map(([name, value]) => [name, structuredClone(value)])),
      ...(secretNames.length ? { secret: [...secretNames] } : {}),
      use: USE
    }
  };
}
