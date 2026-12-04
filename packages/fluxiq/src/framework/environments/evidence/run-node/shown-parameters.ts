import { environmentNodeParamSites, environmentParamAt, environmentParamsWith, type EnvironmentAction, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject } from "../../../../core/index.ts";
import type { EnvironmentViewRendering } from "../../../../runtime/environment-nodes/index.ts";
import { resolveEnvironmentSavedTargets } from "../../targets/index.ts";
import type { EnvironmentCallContext } from "../call-context.ts";
import { environmentModelLens, environmentProjectedValue } from "../model-text/index.ts";

/**
 * A saved step's parameters as the model may be shown the call again, as a live
 * call's are the ids it was made with: each target found in `view` by the id it
 * is shown under there (`rendering`), and one that is not shown there by the
 * attributes of it the environment shows. What a step saves of a target is more
 * than the model reads, and is never part of it.
 */
export function environmentShownParameters(context: Pick<EnvironmentCallContext, "environment" | "rules">, actionName: string, action: EnvironmentAction, parameters: JsonObject, view: EnvironmentView, rendering: Pick<EnvironmentViewRendering, "shown">): JsonObject {
  const { environment, rules } = context;
  const found = resolveEnvironmentSavedTargets(rules, actionName, action, view, parameters);
  const ids = new Map([...rendering.shown.values()].map(({ ref, id }) => [ref, id]));
  const named = Object.fromEntries(environmentNodeParamSites(action, parameters).map(({ path, value }) => [path, (found.ok ? ids.get(String(environmentParamAt(found.parameters, path))) : undefined) ?? value]));
  return environmentProjectedValue(environmentModelLens(environment), environmentParamsWith(parameters, named) as JsonObject) as JsonObject;
}
