// How a domain translates its own refusal codes into Core's refusal kinds. The run's recovery exploration that
// asked it went with `runRuntimeSession` (t1114 B8b); the classifier stays part of the evidence binding a domain
// implements (`../../llm/harness-options/binding.ts`).

import { type AutomationStudioExplorationRefusal } from "./exploration-outcome.ts";

/**
 * How a domain translates its own refusal codes into Core's refusal kinds.
 *
 * Core cannot read a domain's own refusal codes, and must not learn to:
 * the refusal is semantic and the meaning belongs to whoever owns the medium
 * (decision L3). So the domain is handed an opaque string and answers in Core's
 * closed vocabulary, or answers nothing -- and nothing means the action counts
 * as observed. Either way the model is shown the refusal as the action's result
 * and the exploration goes on (t1057): a classified refusal is recorded as one,
 * and is a step that did not happen for a reduction, never an ending.
 */
export type AutomationStudioExplorationRefusalClassifier = (resultCode: string) => AutomationStudioExplorationRefusal | undefined;
