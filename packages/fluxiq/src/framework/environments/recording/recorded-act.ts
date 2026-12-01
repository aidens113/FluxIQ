import { FLOW_INPUT_IDENTIFIER } from "@fluxiq/contracts/fluxnode";
import { environmentActionNodeParams, type Environment, type EnvironmentNode, type EnvironmentRecordingEvent } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject, JsonValue } from "../../../core/index.ts";
import type { EnvironmentNodeRules } from "../../../runtime/environment-nodes/index.ts";
import { automationNodeStateBinding } from "../../automation-service/nodes/index.ts";
import { environmentSavedParameters } from "../targets/index.ts";

/** A recorded act as a saved step: the action it is, and its parameters with every node as an identity record. */
export type EnvironmentRecordedAct = { action: string; parameters: JsonObject };

/**
 * Reads a person's recorded act through the environment's own mapper for its
 * event type. An event with no mapper, a mapper that answers `null`, an action
 * the environment does not declare, or a node parameter that is not a node, is
 * no act at all: nothing is guessed. A mapper that throws is the environment's
 * fault, and its error is not hidden.
 *
 * An act on a secret target (a node that marks any attribute secret) keeps none
 * of what was put into it: every other parameter holding a value (text typed
 * into a PIN field, say) is recorded as withheld, a binding to the run's
 * parameter of the same name with no value behind it, so a replay takes it
 * from the run that replays it and never from the recording.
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
  const parameters = environmentSavedParameters(rules, action, mapped.params as Record<string, JsonValue | EnvironmentNode>, nodes);
  return { action: mapped.action, parameters: withheldIntoSecret(parameters, new Set(environmentActionNodeParams(action)), Object.values(nodes)) };
}

/**
 * The parameters with every value put into a secret target withheld. Each becomes a binding named for what it is: the
 * target's one secret attribute when there is exactly one such value and one such attribute, else the parameter's own
 * name. A flag or nothing says no secret, and is kept.
 */
function withheldIntoSecret(parameters: JsonObject, nodeParams: ReadonlySet<string>, targets: readonly EnvironmentNode[]): JsonObject {
  // A `secret` that is not a list still marks the target secret; it names nothing, so the parameter's own name is used.
  const secret = [...new Set(targets.flatMap((node): string[] => (node.secret === undefined ? [] : Array.isArray(node.secret) ? [...node.secret] : typeof node.secret === "string" ? [node.secret] : [""])))];
  if (secret.length === 0) return parameters;
  const typed = Object.keys(parameters).filter((name) => !nodeParams.has(name) && carriesValue(parameters[name]));
  const withheld: JsonObject = { ...parameters };
  for (const name of typed) {
    const named = typed.length === 1 && secret.length === 1 && FLOW_INPUT_IDENTIFIER.test(secret[0]!) ? secret[0]! : inputName(name);
    withheld[name] = automationNodeStateBinding(named) as unknown as JsonObject;
  }
  return withheld;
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
