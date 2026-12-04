import type { Environment } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject, JsonValue } from "../../../../../core/index.ts";
import type { AutomationStudioLlmEvidenceRuntimeBinding } from "../../../../../runtime/llm/index.ts";
import type { EnvironmentNames } from "../../../names/index.ts";
import { environmentCallFacts } from "./call-facts.ts";
import { environmentStepFacts } from "./step-facts.ts";

type Projector = NonNullable<AutomationStudioLlmEvidenceRuntimeBinding["projectJudgeEvidence"]>;
type Projection = ReturnType<Projector>;

/**
 * What every judge is told of the environment's evidence (`projectJudgeEvidence`):
 *
 * - a state read before or after the acts is the whole view, as a model reads
 *   it, so a judge always has the view the change is judged from and the one it
 *   is judged at, after a host restart too. A state with no view is a gap: it is
 *   never read as nothing having been there;
 * - a call is what it answered besides its view and its rows
 *   (`environmentCallFacts`), under what the action does: it read data, it
 *   acted, or, for a call of none of the actions, it observed;
 * - a saved Flow's step is what its outputs say in plain values
 *   (`environmentStepFacts`);
 * - anything older is kept as Core handed it.
 *
 * It reads only what it is given, and every value of it was already cut and
 * screened for a model.
 */
export function environmentJudgeEvidence(environment: Environment, names: EnvironmentNames): Projector {
  return (input) => {
    const envelope = isObject(input.evidence) ? input.evidence : {};
    const answered: JsonValue = Object.hasOwn(envelope, "evidence") ? envelope.evidence! : input.evidence;
    if (input.source === "state") return stateOf(answered);
    const actionName = input.definitionId === undefined ? undefined : names.actionOf(input.definitionId);
    const action = actionName === undefined ? undefined : environment.actions[actionName];
    const role: Projection["role"] = action === undefined ? "observation" : action.returns === "data" ? "data" : "action";
    const source: JsonObject = isObject(envelope.source) ? { source: envelope.source } : {};
    if (!isObject(answered)) return { role, evidence: { ...source, ...(answered === null ? {} : { answered }) } };
    const facts = input.source === "flow-attempt" ? environmentStepFacts(answered) : environmentCallFacts(answered);
    return { role, evidence: { ...source, ...facts } };
  };
}

function stateOf(value: JsonValue): Projection {
  if (!isObject(value) || typeof value.view !== "string") return { role: "observation", missing: ["environment_judge.view_missing"] };
  return { role: "observation", evidence: { view: value.view } };
}

function isObject(value: JsonValue | undefined): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
