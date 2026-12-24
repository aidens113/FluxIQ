import { serializeCanonicalJson } from "@fluxiq/contracts/connections";
import type { JsonObject, JsonValue } from "@fluxiq/contracts/core";
import type {
  EnvironmentActionCall,
  EnvironmentNodeAttributeMap,
  EnvironmentNodeAttributeValue
} from "@fluxiq/contracts/environment-nodes";
import type {
  SymbolicActScope,
  SymbolicLastingClass,
  SymbolicPermissionAuthorizationInput,
  SymbolicPermissionAuthorizationResult
} from "./types.ts";

function toAttributeValue(value: JsonValue): EnvironmentNodeAttributeValue | undefined {
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  if (Array.isArray(value)) {
    const strings = value.filter((item): item is string => typeof item === "string");
    return strings.length === value.length ? strings : undefined;
  }
  if (value !== null && typeof value === "object") {
    const record: Record<string, string> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (typeof entry !== "string") {
        return undefined;
      }
      record[key] = entry;
    }
    return record;
  }
  return undefined;
}

function toAttributeMap(
  attributes: Readonly<Record<string, JsonValue>>
): EnvironmentNodeAttributeMap {
  const result: EnvironmentNodeAttributeMap = {};
  for (const [key, value] of Object.entries(attributes)) {
    const converted = toAttributeValue(value);
    if (converted !== undefined) {
      result[key] = converted;
    }
  }
  return result;
}

function buildActionCall(
  input: SymbolicPermissionAuthorizationInput
): EnvironmentActionCall {
  const params: JsonObject = input.params !== undefined ? { ...input.params } : {};
  const nodes: Record<string, EnvironmentNodeAttributeMap> = {};
  if (input.targetNode !== undefined) {
    nodes.target = toAttributeMap(input.targetNode.attributes);
  }
  return {
    action: input.action,
    params,
    nodes
  };
}

/**
 * Creates a per-run anti-double-act scope tracking lasting actions already sent
 * so the same lasting action cannot execute twice on the same target identity.
 */
export function createSymbolicActScope(): SymbolicActScope {
  const sent = new Set<string>();
  return {
    hasSent: (actKey: string) => sent.has(actKey),
    markSent: (actKey: string) => {
      sent.add(actKey);
    },
    sentKeys: () => [...sent]
  };
}

/**
 * Fail-closed lasting-action permission gate and anti-double-act guard.
 * Refuses execution BEFORE dispatch whenever:
 * 1. The action is undeclared on the environment.
 * 2. The action is lasting (`environment.actions[action].lasting`, `environment.lastingAct`, or `safety === "lasting"`)
 *    and this exact lasting act on this target identity was already sent in `actScope`.
 * 3. The action is lasting and `onLastingPermission` is absent or returns `{ allowed: false }`.
 */
export async function authorizeSymbolicAction(
  input: SymbolicPermissionAuthorizationInput
): Promise<SymbolicPermissionAuthorizationResult> {
  const { environment, action, targetNode, targetNodeId, params, safety, actScope, onLastingPermission } = input;
  const actionDef = Object.hasOwn(environment.actions, action)
    ? environment.actions[action]
    : undefined;

  if (actionDef === undefined) {
    return {
      allowed: false,
      isLasting: safety === "lasting",
      status: "permission_refused",
      endingCode: "permission_refused",
      reason: `Undeclared action "${action}" is not registered on environment "${environment.id}".`
    };
  }

  const declaredLasting = actionDef.lasting;
  const dynamicLasting =
    environment.lastingAct !== undefined
      ? environment.lastingAct(buildActionCall(input))
      : undefined;
  const isLasting =
    declaredLasting !== undefined || dynamicLasting !== undefined || safety === "lasting";

  if (!isLasting) {
    return { allowed: true, isLasting: false };
  }

  const lastingClass: SymbolicLastingClass = declaredLasting ?? dynamicLasting ?? "lasting";
  const targetIdentity = targetNode?.nodeId ?? targetNodeId ?? "__environment__";
  const actKey = serializeCanonicalJson({
    action,
    lastingClass,
    targetIdentity
  });

  if (actScope.hasSent(actKey)) {
    return {
      allowed: false,
      isLasting: true,
      lastingClass,
      actKey,
      targetIdentity,
      status: "permission_refused",
      endingCode: "double_lasting_act_refused",
      reason: `Refused duplicate lasting action "${action}" (${lastingClass}) on target "${targetIdentity}": already sent in this run.`
    };
  }

  if (onLastingPermission === undefined) {
    return {
      allowed: false,
      isLasting: true,
      lastingClass,
      actKey,
      targetIdentity,
      status: "waiting_for_person",
      endingCode: "permission_refused",
      reason: `Lasting action "${action}" (${lastingClass}) on target "${targetIdentity}" requires explicit permission before dispatch.`
    };
  }

  const decision = await onLastingPermission({
    environmentId: environment.id,
    action,
    lastingClass,
    targetIdentity,
    ...(targetNode !== undefined ? { targetNode } : {}),
    ...(params !== undefined ? { params } : {}),
    safety
  });

  if (!decision.allowed) {
    return {
      allowed: false,
      isLasting: true,
      lastingClass,
      actKey,
      targetIdentity,
      status: decision.waitForPerson === true ? "waiting_for_person" : "permission_refused",
      endingCode: "permission_refused",
      reason:
        decision.reason ??
        `Lasting action "${action}" (${lastingClass}) on target "${targetIdentity}" was refused by permission gate.`
    };
  }

  return {
    allowed: true,
    isLasting: true,
    lastingClass,
    actKey,
    targetIdentity
  };
}
