import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject } from "../../../../core/index.ts";
import type { EnvironmentNodeRules } from "../../../../runtime/environment-nodes/index.ts";
import { environmentRouteSignature, environmentRouteState } from "../route-state/index.ts";

/** Where a run stood in an environment at one moment: the client, the signature of its view, and what the view said of itself, whole. */
export type EnvironmentPlace = { sessionId: string; signature: JsonObject; context: string };

export function environmentPlace(rules: EnvironmentNodeRules, sessionId: string, view: EnvironmentView): EnvironmentPlace {
  const context = Object.entries(view.context ?? {}).sort(([left], [right]) => (left < right ? -1 : 1));
  return { sessionId, signature: environmentRouteSignature(environmentRouteState(rules, view)), context: context.length === 0 ? "" : JSON.stringify(context) };
}
