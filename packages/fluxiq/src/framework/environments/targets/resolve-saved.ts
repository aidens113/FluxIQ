import { environmentNodeParamSites, environmentParamsWith, type EnvironmentAction, type EnvironmentNode, type EnvironmentNodeAttributeMap, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject } from "../../../core/index.ts";
import { environmentNodeEvidence, environmentNodeIdentityRecord, environmentNodeKeyParts, environmentNodesContradict, environmentViewNodes, matchEnvironmentNode, type EnvironmentNodeIdentityRecord, type EnvironmentNodeRules } from "../../../runtime/environment-nodes/index.ts";
import { environmentOffered } from "./offered.ts";
import { environmentRowNodeRecord } from "./row/index.ts";
import { environmentSavedNode } from "./saved-node.ts";
import { environmentTargetRules } from "./target-rules.ts";

/** Why a saved step's target could not be found in the current view. */
export type EnvironmentTargetRefusalCode = "environment.target_unsaved" | "environment.target_not_found" | "environment.target_ambiguous" | "environment.action_not_offered";

/**
 * A saved step's parameters against the current view: each node parameter, at
 * the top level or below it, becomes the matched node's `ref`, `ref` is the
 * first node parameter's, and `nodes` holds each matched node's non-secret
 * attributes by its path for the environment's own code.
 */
export type EnvironmentTargetResolution =
  | { ok: true; parameters: JsonObject; ref?: string; nodes: Record<string, EnvironmentNodeAttributeMap> }
  | { ok: false; code: EnvironmentTargetRefusalCode; parameter: string; message: string };

/**
 * Finds every saved target of one action in a view by identity, with no model:
 * the unambiguous best match at or above the environment's `sameNodeAt`
 * (`matchEnvironmentNode`). Ambiguity and no match are refusals, never a
 * guess, and so is a match that does not offer the action
 * (`environmentOffered`). What the action reads of a target a step saved does not
 * say which node it is (`environmentTargetRules`); a row is told apart by all of
 * it. The caller hands a refusal to Core's
 * existing recovery.
 *
 * A row's own node (`EnvironmentRowNode`) is found only among the nodes it
 * could be: those every `idFrom` attribute reads the same on, and which the
 * environment does not tell apart from it. The rows of a list are as alike as
 * nodes come, so the next most alike is another row; where none of them is this
 * one, it is gone.
 */
export function resolveEnvironmentSavedTargets(rules: EnvironmentNodeRules, actionName: string, action: EnvironmentAction, view: EnvironmentView, parameters: JsonObject): EnvironmentTargetResolution {
  const refs: Record<string, string> = {};
  const nodes: Record<string, EnvironmentNodeAttributeMap> = {};
  const candidates = environmentViewNodes(view);
  let ref: string | undefined;
  for (const { path, value, above } of environmentNodeParamSites(action, parameters)) {
    const row = above ? undefined : environmentRowNodeRecord(value);
    const saved = row ?? (above ? undefined : environmentSavedNode(value));
    if (!saved) return { ok: false, code: "environment.target_unsaved", parameter: path, message: `Parameter ${path} holds no saved target, nor a node of a row.` };
    const targetRules = row ? rules : environmentTargetRules(rules, action);
    const allowed = row ? couldBe(targetRules, row, candidates) : couldBeSaved(targetRules, saved, candidates);
    const match = matchEnvironmentNode(targetRules, saved, allowed);
    if (match.status === "ambiguous") return { ok: false, code: "environment.target_ambiguous", parameter: path, message: `${match.nodes.length} candidates match the target of ${path} equally well.` };
    if (match.status === "none") return { ok: false, code: "environment.target_not_found", parameter: path, message: row ? `The row's own node, the target of ${path}, is gone.` : `No candidate matches the target of ${path}.` };
    if (!environmentOffered.on(actionName, action, view, match.node)) return { ok: false, code: "environment.action_not_offered", parameter: path, message: `The target of ${path} does not offer ${actionName}.` };
    refs[path] = match.node.ref;
    nodes[path] = environmentNodeIdentityRecord(rules, match.node).attributes;
    ref ??= match.node.ref;
  }
  return { ok: true, parameters: environmentParamsWith(parameters, refs), ...(ref === undefined ? {} : { ref }), nodes };
}

/** The candidates a standalone saved node could be: never a contradicting node. */
function couldBeSaved(rules: EnvironmentNodeRules, saved: EnvironmentNodeIdentityRecord, candidates: readonly EnvironmentNode[]): EnvironmentNode[] {
  const evidence = environmentNodeEvidence(rules, saved);
  return candidates.filter((candidate) => !environmentNodesContradict(evidence, environmentNodeEvidence(rules, candidate)));
}

/** The candidates a row's node could be (see above). */
function couldBe(rules: EnvironmentNodeRules, row: EnvironmentNodeIdentityRecord, candidates: readonly EnvironmentNode[]): EnvironmentNode[] {
  const key = JSON.stringify(environmentNodeKeyParts(rules, row));
  const evidence = environmentNodeEvidence(rules, row);
  return candidates.filter((candidate) => JSON.stringify(environmentNodeKeyParts(rules, candidate)) === key && !environmentNodesContradict(evidence, environmentNodeEvidence(rules, candidate)));
}
