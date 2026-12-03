import { FLOW_INPUT_IDENTIFIER } from "@fluxiq/contracts/fluxnode";
import { environmentNodeParamSites, type Environment, type EnvironmentNode, type EnvironmentRecordingEvent } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject, JsonValue } from "../../../core/index.ts";
import type { EnvironmentNodeRules } from "../../../runtime/environment-nodes/index.ts";
import { automationNodeStateBinding } from "../../automation-service/nodes/index.ts";
import { environmentSavedParameters } from "../targets/index.ts";

/** A recorded act as a saved step: the action it is, and its parameters with every node as an identity record. */
export type EnvironmentRecordedAct = { action: string; parameters: JsonObject };

/**
 * Reads a person's recorded act through the environment's own mapper for its
 * event type. An event with no mapper, a mapper that answers `null`, an action
 * the environment does not declare, or a node parameter, at any depth, that is
 * not a node, is no act at all: nothing is guessed. A mapper that throws is the environment's
 * fault, and its error is not hidden.
 *
 * An act on a secret target (a node that marks any attribute secret) keeps none
 * of what was put into it: every other value of the act (text typed into a PIN
 * field, say), beside its nodes at any depth too, is recorded as withheld, a
 * binding to the run's parameter of the same name with no value behind it, so a
 * replay takes it from the run that replays it and never from the recording.
 */
export function environmentRecordedAct(environment: Environment, rules: EnvironmentNodeRules, event: EnvironmentRecordingEvent): EnvironmentRecordedAct | null {
  const mapper = Object.hasOwn(environment.recording, event.eventType) ? environment.recording[event.eventType] : undefined;
  if (!mapper) return null;
  const mapped = mapper(event);
  if (!mapped || !Object.hasOwn(environment.actions, mapped.action)) return null;
  const action = environment.actions[mapped.action]!;
  const nodes: Record<string, EnvironmentNode> = {};
  for (const { path, value, above } of environmentNodeParamSites(action, mapped.params)) {
    if (above || !isNode(value)) return null;
    nodes[path] = value;
  }
  const parameters = environmentSavedParameters(rules, action, mapped.params as Record<string, JsonValue | EnvironmentNode>, nodes);
  return { action: mapped.action, parameters: withheldIntoSecret(parameters, nodes) };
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
  const targets = Object.keys(nodes).map((path) => path.split("."));
  let typed = 0;
  withTyped(parameters, targets, [], () => {
    typed += 1;
    return null;
  });
  const one = typed === 1 && secret.length === 1 && FLOW_INPUT_IDENTIFIER.test(secret[0]!) ? secret[0]! : undefined;
  return withTyped(parameters, targets, [], (at) => automationNodeStateBinding(one ?? inputName(at.join("."))) as unknown as JsonObject) as JsonObject;
}

/** A copy with every value that is no node of the act (`targets`, by path) replaced: whole, but looked into wherever a node stands below it. */
function withTyped(value: JsonValue, targets: readonly (readonly string[])[], at: readonly string[], replace: (at: readonly string[]) => JsonValue): JsonValue {
  if (targets.some((target) => target.length === at.length && leads(at, target))) return value;
  if (typeof value === "object" && value !== null && (at.length === 0 || targets.some((target) => leads(at, target)))) {
    if (Array.isArray(value)) return value.map((item, index) => withTyped(item, targets, [...at, String(index)], replace));
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, withTyped(item, targets, [...at, key], replace)]));
  }
  return carriesValue(value) ? replace(at) : value;
}

function leads(at: readonly string[], target: readonly string[]): boolean {
  return at.every((key, index) => target[index] === key);
}

function carriesValue(value: JsonValue | undefined): boolean {
  return value !== undefined && value !== null && typeof value !== "boolean";
}

/** A parameter's name as a run input's: what the input rules allow, anything else made into `_`. */
function inputName(name: string): string {
  const cleaned = name.replace(/[^A-Za-z0-9_]/gu, "_");
  return FLOW_INPUT_IDENTIFIER.test(cleaned) ? cleaned : `_${cleaned}`;
}

function isNode(value: unknown): value is EnvironmentNode {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const node = value as { ref?: unknown; attributes?: unknown };
  return typeof node.ref === "string" && typeof node.attributes === "object" && node.attributes !== null && !Array.isArray(node.attributes);
}
