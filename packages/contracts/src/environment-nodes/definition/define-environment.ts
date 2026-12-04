import { FLUXNODE_RUNTIME_RULE, fluxNodeRuntimeSchema } from "../../fluxnode/spec/index.ts";
import type { EnvironmentActions } from "./action/index.ts";
import type { EnvironmentDefinition } from "./definition.ts";
import type { Environment } from "./environment.ts";
import { EnvironmentDefinitionError } from "./error/index.ts";
import { requireEnvironmentPart } from "./validate/require-part.ts";
import { validateEnvironmentActions } from "./validate/actions.ts";
import { validateEnvironmentAttributes } from "./validate/attributes.ts";
import { defaultEnvironmentResult } from "./validate/default-result.ts";
import { validateEnvironmentIdentity } from "./validate/identity.ts";
import { ENVIRONMENT_NAME } from "./validate/name.ts";
import { DEFAULT_ENVIRONMENT_WORDS } from "./words.ts";

function nonEmpty(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

/**
 * Checks an environment definition and returns it frozen, with defaults resolved.
 * Throws an `EnvironmentDefinitionError` whose message starts with a stable `environment.*` code.
 */
export function defineEnvironment<A extends EnvironmentActions>(definition: EnvironmentDefinition<A>): Environment<A> {
  if (typeof definition.id !== "string" || !ENVIRONMENT_NAME.test(definition.id)) {
    throw new EnvironmentDefinitionError("environment.invalid_id", `id "${String(definition.id)}" must use lowercase letters, digits, "_" and "-".`);
  }
  if (!nonEmpty(definition.title)) throw new EnvironmentDefinitionError("environment.invalid_title", "title is empty.");
  if (!nonEmpty(definition.runtime)) throw new EnvironmentDefinitionError("environment.invalid_runtime", "runtime must name the FluxNode runtime this environment serves.");
  if (!fluxNodeRuntimeSchema.safeParse(definition.runtime).success) throw new EnvironmentDefinitionError("environment.invalid_runtime", `runtime "${definition.runtime}" is not a FluxNode runtime id. ${FLUXNODE_RUNTIME_RULE}`);
  const attributes = validateEnvironmentAttributes(requireEnvironmentPart(definition.attributes, "attributes"));
  const identity = validateEnvironmentIdentity(requireEnvironmentPart(definition.identity, "identity"), attributes);
  const actions = validateEnvironmentActions(requireEnvironmentPart(definition.actions, "actions"), attributes);
  if (!nonEmpty(definition.guidance?.instructions)) throw new EnvironmentDefinitionError("environment.invalid_guidance", "guidance.instructions is empty.");
  const words = definition.words ?? DEFAULT_ENVIRONMENT_WORDS;
  if (!nonEmpty(words.view) || !nonEmpty(words.node)) throw new EnvironmentDefinitionError("environment.invalid_words", "words.view and words.node must both be set.");
  const scope = definition.scope;
  if (scope !== undefined && [scope.start, scope.allows, scope.atStart].some((hook) => hook !== undefined && typeof hook !== "function")) {
    throw new EnvironmentDefinitionError("environment.invalid_scope", "scope.start, scope.allows and scope.atStart must be functions.");
  }
  const guidance = Object.freeze({
    instructions: definition.guidance.instructions,
    ...(definition.guidance.examples === undefined ? {} : { examples: Object.freeze([...definition.guidance.examples]) })
  });
  return Object.freeze({
    id: definition.id,
    title: definition.title,
    runtime: definition.runtime,
    attributes: Object.freeze(attributes),
    identity,
    actions,
    recording: Object.freeze({ ...definition.recording }),
    result: definition.result ?? defaultEnvironmentResult,
    ...(definition.lastingAct === undefined ? {} : { lastingAct: definition.lastingAct }),
    ...(definition.check === undefined ? {} : { check: definition.check }),
    ...(scope === undefined ? {} : { scope: Object.freeze({ ...scope }) }),
    ...(definition.trace === undefined ? {} : { trace: Object.freeze({ ...definition.trace }) }),
    guidance,
    words: Object.freeze({ ...words })
  });
}
