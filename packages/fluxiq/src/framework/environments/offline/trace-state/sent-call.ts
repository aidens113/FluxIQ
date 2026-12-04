import { environmentParamsWith, type EnvironmentAction, type EnvironmentActionCall, type EnvironmentNodeAttributeMap } from "@fluxiq/contracts/environment-nodes";
import type { ClientGatewayTraceOperation, ClientGatewayTraceStateSight } from "../../../../client-gateway/index.ts";
import type { JsonObject } from "../../../../core/index.ts";
import { environmentNodeIdentityRecord, type EnvironmentNodeRules } from "../../../../runtime/environment-nodes/index.ts";
import type { EnvironmentNames } from "../../names/index.ts";
import { EnvironmentInvalidLastingActError, environmentLastingActs } from "../../permission/index.ts";
import type { EnvironmentWithTrace } from "./environment.ts";
import { EnvironmentSight, type EnvironmentSightTarget } from "./sight.ts";

/** A command sent to the environment's client, read against the view it was sent on. */
export type EnvironmentSentCall = {
  action: EnvironmentAction;
  /** The call as environment code sees it: each target's non-secret attributes, where the view has the target. */
  call: EnvironmentActionCall;
  targets: readonly EnvironmentSightTarget[];
  /** Whether every target was found in the view. */
  placed: boolean;
  /** Whether it does something lasting: it was sent as one that can, or the environment says so of the targets found; one it cannot say it of does. */
  lasts: boolean;
  /** Whether it may do something lasting: it does, or its targets are not known. */
  mayLast: boolean;
  /** The parameters that make it the same call as another, its targets apart (`trace.comparedParams`). */
  compared: JsonObject;
};

/** What a command is to the environment; `undefined` for a command of another one. */
export function environmentSentCall(environment: EnvironmentWithTrace, names: EnvironmentNames, rules: EnvironmentNodeRules, operation: ClientGatewayTraceOperation, sight: ClientGatewayTraceStateSight | null | undefined): EnvironmentSentCall | undefined {
  const name = names.actionOf(operation.actionType);
  const action = name === undefined ? undefined : environment.actions[name];
  if (name === undefined || action === undefined) return undefined;
  const sent = operation.compared.parameters;
  const params: JsonObject = isRecord(sent) ? (sent as JsonObject) : {};
  const targets = EnvironmentSight.targets(action, params, EnvironmentSight.of(sight));
  const nodes: Record<string, EnvironmentNodeAttributeMap> = {};
  for (const target of targets) if (target.node !== undefined) nodes[target.path] = environmentNodeIdentityRecord(rules, target.node).attributes;
  const call: EnvironmentActionCall = { action: name, params, nodes };
  const placed = targets.every((target) => target.node !== undefined);
  const lasts = operation.lasting === true || doesLast(environment, call);
  return {
    action, call, targets, placed, lasts,
    mayLast: !placed || lasts,
    compared: environmentParamsWith(environment.trace?.comparedParams?.(call) ?? params, Object.fromEntries(targets.map((target) => [target.path, undefined])))
  };
}

function doesLast(environment: EnvironmentWithTrace, call: EnvironmentActionCall): boolean {
  try {
    return environmentLastingActs(environment, call).length > 0;
  } catch (error) {
    if (error instanceof EnvironmentInvalidLastingActError) return true;
    throw error;
  }
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
