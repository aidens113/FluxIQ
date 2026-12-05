import { FLOW_INPUT_IDENTIFIER } from "@fluxiq/contracts/fluxnode";
import type { Environment, EnvironmentNode, EnvironmentRecordingEvent } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject, JsonValue } from "../../../../core/index.ts";
import type { EnvironmentNodeRules } from "../../../../runtime/environment-nodes/index.ts";
import { automationNodeStateBinding } from "../../../automation-service/nodes/index.ts";
import { environmentSavedParameters } from "../../targets/index.ts";
import { environmentMappedAct } from "./mapped-act.ts";

/** A recorded act as a saved step: the action it is, and its parameters with every node as an identity record. */
export type EnvironmentRecordedAct = { action: string; parameters: JsonObject };

/**
 * Reads a person's recorded act through the environment's own mapper
 * (`environmentMappedAct`, which says what is no act at all).
 *
 * An act on a secret target (a node that marks any attribute secret) keeps none
 * of what was put into it: every other value of the act (text typed into a PIN
 * field, say), beside its nodes at any depth too, is recorded as withheld, a
 * binding to the run's parameter of the same name with no value behind it, so a
 * replay takes it from the run that replays it and never from the recording.
 */
export function environmentRecordedAct(environment: Environment, rules: EnvironmentNodeRules, event: EnvironmentRecordingEvent): EnvironmentRecordedAct | null {
  const mapped = environmentMappedAct(environment, event);
  if (!mapped) return null;
  const parameters = environmentSavedParameters(rules, environment.actions[mapped.action]!, mapped.params, mapped.nodes);
  return { action: mapped.action, parameters: withheldIntoSecret(parameters, mapped.nodes) };
}

/**
 * The parameters with every value put into a secret target withheld. Each becomes a binding named for what it is: the
 * target's one secret attribute when there is exactly one such value and one such attribute, else the parameter's own
 * name (its path, below the top level). A flag or nothing says no secret, and is kept.
 */
function withheldIntoSecret(parameters: JsonObject, nodes: Readonly<Record<string, EnvironmentNode>>): JsonObject {
  // A `secret` that is not a list still marks the target secret; it names nothing, so the parameter's own name is used.
  const secret = [...new Set(Object.values(nodes).flatMap((node): string[] => (node.secret === undefined ? [] : Array.isArray(node.secret) ? [...node.secret] : typeof node.secret === "string" ? [node.secret] : [""])))];
  if (secret.length === 0) return parameters;
  const targets = pathsTree(Object.keys(nodes));
  let typed = 0;
  withTyped(parameters, targets, [], () => {
    typed += 1;
    return null;
  });
  const one = typed === 1 && secret.length === 1 && FLOW_INPUT_IDENTIFIER.test(secret[0]!) ? secret[0]! : undefined;
  return withTyped(parameters, targets, [], (at) => automationNodeStateBinding(one ?? inputName(at.join("."))) as unknown as JsonObject) as JsonObject;
}

/** Paths by their first key, then the next: where an act's nodes stand, and what leads to them. */
type PathsTree = { ends: boolean; below: Map<string, PathsTree> };

function pathsTree(paths: readonly string[]): PathsTree {
  const tree: PathsTree = { ends: false, below: new Map() };
  for (const path of paths) {
    let at = tree;
    for (const key of path.split(".")) {
      const below: PathsTree = at.below.get(key) ?? { ends: false, below: new Map() };
      at.below.set(key, below);
      at = below;
    }
    at.ends = true;
  }
  return tree;
}

/**
 * A copy with every value that is no node of the act (`targets`, by path) replaced: whole, but looked into wherever a node
 * stands below it, which is no deeper than the action declares its nodes.
 */
function withTyped(value: JsonValue, targets: PathsTree | undefined, at: readonly string[], replace: (at: readonly string[]) => JsonValue): JsonValue {
  if (targets?.ends) return value;
  if (typeof value === "object" && value !== null && targets !== undefined) {
    if (Array.isArray(value)) return value.map((item, index) => withTyped(item, targets.below.get(String(index)), [...at, String(index)], replace));
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, withTyped(item, targets.below.get(key), [...at, key], replace)]));
  }
  return carriesValue(value) ? replace(at) : value;
}

function carriesValue(value: JsonValue | undefined): boolean {
  return value !== undefined && value !== null && typeof value !== "boolean";
}

/** A parameter's name as a run input's: what the input rules allow, anything else made into `_`. */
function inputName(name: string): string {
  const cleaned = name.replace(/[^A-Za-z0-9_]/gu, "_");
  return FLOW_INPUT_IDENTIFIER.test(cleaned) ? cleaned : `_${cleaned}`;
}
