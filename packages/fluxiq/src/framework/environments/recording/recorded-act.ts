import { environmentActionNodeParams, type Environment, type EnvironmentNode, type EnvironmentRecordingEvent } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject, JsonValue } from "../../../core/index.ts";
import type { EnvironmentNodeRules } from "../../../runtime/environment-nodes/index.ts";
import { environmentSavedParameters } from "../targets/index.ts";

/** A recorded act as a saved step: the action it is, and its parameters with every node as an identity record. */
export type EnvironmentRecordedAct = { action: string; parameters: JsonObject };

/**
 * Reads a person's recorded act through the environment's own mapper for its
 * event type. An event with no mapper, a mapper that answers `null`, an action
 * the environment does not declare, or a node parameter that is not a node, is
 * no act at all: nothing is guessed. A mapper that throws is the environment's
 * fault, and its error is not hidden.
 */
export function environmentRecordedAct(environment: Environment, rules: EnvironmentNodeRules, event: EnvironmentRecordingEvent): EnvironmentRecordedAct | null {
  const mapper = Object.hasOwn(environment.recording, event.eventType) ? environment.recording[event.eventType] : undefined;
  if (!mapper) return null;
  const mapped = mapper(event);
  if (!mapped || !Object.hasOwn(environment.actions, mapped.action)) return null;
  const action = environment.actions[mapped.action]!;
  const nodes: Record<string, EnvironmentNode> = {};
  for (const name of environmentActionNodeParams(action)) {
    const value = mapped.params[name];
    if (value === undefined) continue;
    if (!isNode(value)) return null;
    nodes[name] = value;
  }
  return { action: mapped.action, parameters: environmentSavedParameters(rules, action, mapped.params as Record<string, JsonValue | EnvironmentNode>, nodes) };
}

function isNode(value: unknown): value is EnvironmentNode {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const node = value as { ref?: unknown; attributes?: unknown };
  return typeof node.ref === "string" && typeof node.attributes === "object" && node.attributes !== null && !Array.isArray(node.attributes);
}
