import { environmentNodeParamSites, type Environment, type EnvironmentNode, type EnvironmentRecordingEvent } from "@fluxiq/contracts/environment-nodes";
import type { JsonValue } from "../../../../core/index.ts";

/** A recorded act as the environment's own mapper reads it: the action it names, its parameters as mapped, and each node they hold, by its parameter path. */
export type EnvironmentMappedAct = { action: string; params: Record<string, JsonValue | EnvironmentNode>; nodes: Record<string, EnvironmentNode> };

/**
 * Reads a person's recorded act through the environment's own mapper for its
 * event type. An event with no mapper, a mapper that answers `null`, an action
 * the environment does not declare, or a node parameter, at any depth, that is
 * not a node, is no act at all: nothing is guessed. A mapper that throws is the
 * environment's fault, and its error is not hidden.
 */
export function environmentMappedAct(environment: Environment, event: EnvironmentRecordingEvent): EnvironmentMappedAct | null {
  const mapper = Object.hasOwn(environment.recording, event.eventType) ? environment.recording[event.eventType] : undefined;
  if (!mapper) return null;
  const mapped = mapper(event);
  if (!mapped || !Object.hasOwn(environment.actions, mapped.action)) return null;
  const nodes: Record<string, EnvironmentNode> = {};
  for (const { path, value, above } of environmentNodeParamSites(environment.actions[mapped.action]!, mapped.params)) {
    if (above || !isNode(value)) return null;
    nodes[path] = value;
  }
  return { action: mapped.action, params: mapped.params, nodes };
}

function isNode(value: unknown): value is EnvironmentNode {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const node = value as { ref?: unknown; attributes?: unknown };
  return typeof node.ref === "string" && typeof node.attributes === "object" && node.attributes !== null && !Array.isArray(node.attributes);
}
