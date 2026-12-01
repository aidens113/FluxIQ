import { environmentActionNodeParams, type EnvironmentAction, type EnvironmentNodeAttributeMap, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject } from "../../../core/index.ts";
import { environmentNodeIdentityRecord, environmentViewNodes, matchEnvironmentNode, type EnvironmentNodeRules } from "../../../runtime/environment-nodes/index.ts";
import { environmentSavedNode } from "./saved-node.ts";

/** Why a saved step's target could not be found in the current view. */
export type EnvironmentTargetRefusalCode = "environment.target_unsaved" | "environment.target_not_found" | "environment.target_ambiguous" | "environment.action_not_offered";

/**
 * A saved step's parameters against the current view: each node parameter
 * becomes the matched node's `ref`, `ref` is the first node parameter's, and
 * `nodes` holds each matched node's non-secret attributes for the
 * environment's own code.
 */
export type EnvironmentTargetResolution =
  | { ok: true; parameters: JsonObject; ref?: string; nodes: Record<string, EnvironmentNodeAttributeMap> }
  | { ok: false; code: EnvironmentTargetRefusalCode; parameter: string; message: string };

/**
 * Finds every saved target of one action in a view by identity, with no model:
 * the unambiguous best match at or above the environment's `sameNodeAt`
 * (`matchEnvironmentNode`). Ambiguity and no match are refusals, never a
 * guess, and so is a match that does not offer the action. The caller hands a
 * refusal to Core's existing recovery.
 */
export function resolveEnvironmentSavedTargets(rules: EnvironmentNodeRules, actionName: string, action: EnvironmentAction, view: EnvironmentView, parameters: JsonObject): EnvironmentTargetResolution {
  const resolved: JsonObject = { ...parameters };
  const nodes: Record<string, EnvironmentNodeAttributeMap> = {};
  const candidates = environmentViewNodes(view);
  let ref: string | undefined;
  for (const name of environmentActionNodeParams(action)) {
    if (parameters[name] === undefined) continue;
    const saved = environmentSavedNode(parameters[name]);
    if (!saved) return { ok: false, code: "environment.target_unsaved", parameter: name, message: `Parameter ${name} holds no saved target.` };
    const match = matchEnvironmentNode(rules, saved, candidates);
    if (match.status === "ambiguous") return { ok: false, code: "environment.target_ambiguous", parameter: name, message: `${match.nodes.length} candidates match the target of ${name} equally well.` };
    if (match.status === "none") return { ok: false, code: "environment.target_not_found", parameter: name, message: `No candidate matches the target of ${name}.` };
    if (!(match.node.actions ?? []).includes(actionName)) return { ok: false, code: "environment.action_not_offered", parameter: name, message: `The target of ${name} does not offer ${actionName}.` };
    resolved[name] = match.node.ref;
    nodes[name] = environmentNodeIdentityRecord(rules, match.node).attributes;
    ref ??= match.node.ref;
  }
  return { ok: true, parameters: resolved, ...(ref === undefined ? {} : { ref }), nodes };
}
