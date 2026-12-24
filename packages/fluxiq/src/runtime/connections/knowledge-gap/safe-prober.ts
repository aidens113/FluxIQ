import type { ActionSafetyLevel } from "@fluxiq/contracts/connections";
import type { JsonObject, JsonValue } from "@fluxiq/contracts/core";
import type {
  Environment,
  EnvironmentActionCall,
  EnvironmentNodeAttributeMap,
  EnvironmentNodeAttributeValue
} from "@fluxiq/contracts/environment-nodes";
import { compareCodeUnits } from "../knowledge-base/index.ts";
import { buildActionKey, resolveEffectiveSafety } from "../planner/index.ts";
import type { WorkingMemoryNodeSnapshot } from "../working-memory/index.ts";
import type { SafeProbeCandidate, SelectSafeProbeInput } from "./types.ts";

const EMPTY_PARAMS: Readonly<Record<string, JsonValue>> = Object.freeze({});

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

function buildProbeActionCall(
  actionName: string,
  targetNode: WorkingMemoryNodeSnapshot | undefined,
  params: JsonObject
): EnvironmentActionCall {
  const nodes: Record<string, EnvironmentNodeAttributeMap> = {};
  if (targetNode !== undefined) {
    nodes.target = toAttributeMap(targetNode.attributes);
  }
  return {
    action: actionName,
    params,
    nodes
  };
}

/** Builds a canonical deduplication key for a safe probe attempt at a given state signature. */
export function buildSafeProbeKey(
  stateSignature: string,
  action: string,
  targetNodeId: string | undefined,
  params: Readonly<Record<string, JsonValue>> = EMPTY_PARAMS
): string {
  return `${stateSignature}::${buildActionKey(action, targetNodeId, params)}`;
}

/**
 * Fail-closed check verifying an environment action call is safe to probe automatically.
 * Returns `true` ONLY when:
 * 1. Action is declared on `environment.actions`,
 * 2. `explorable === true`,
 * 3. `lasting === undefined`,
 * 4. `consequences === undefined`,
 * 5. `environment.lastingAct` does not flag the call (and does not throw), and
 * 6. Action params validate without unprovided free-form arguments.
 */
export function isSafeExplorableCall(params: {
  readonly environment: Environment;
  readonly actionName: string;
  readonly targetNode?: WorkingMemoryNodeSnapshot;
}): boolean {
  const { environment, actionName, targetNode } = params;
  if (!Object.hasOwn(environment.actions, actionName)) {
    return false;
  }
  const decl = environment.actions[actionName];
  if (decl === undefined) {
    return false;
  }
  if (decl.explorable !== true) {
    return false;
  }
  if (decl.lasting !== undefined) {
    return false;
  }
  if (decl.consequences !== undefined) {
    return false;
  }

  const probePayload: JsonObject =
    targetNode !== undefined ? { target: targetNode.nodeId } : {};
  const payloadValid =
    decl.params.safeParse(probePayload).success ||
    (targetNode !== undefined && decl.params.safeParse({}).success);
  if (!payloadValid) {
    return false;
  }

  if (environment.lastingAct !== undefined) {
    try {
      const dynamicLasting = environment.lastingAct(
        buildProbeActionCall(actionName, targetNode, {})
      );
      if (dynamicLasting !== undefined) {
        return false;
      }
    } catch {
      return false;
    }
  }

  return true;
}

type RankedProbeCandidate = {
  readonly candidate: SafeProbeCandidate;
  readonly isReadOnly: boolean;
};

/**
 * Fail-closed safe prober.
 * Selects the next untried non-lasting `explorable: true` action candidate in deterministic order,
 * preferring read-only (`returns: "data"`) probes first. Returns `undefined` when no safe probes remain.
 */
export function selectSafeProbeCandidate(
  input: SelectSafeProbeInput
): SafeProbeCandidate | undefined {
  const { environment, workingMemory, triedProbeKeys, knowledgeBase } = input;
  const candidates: RankedProbeCandidate[] = [];
  const seenProbeKeys = new Set<string>();

  const sortedNodes = [...workingMemory.nodes.values()].sort((left, right) =>
    compareCodeUnits(left.nodeId, right.nodeId)
  );

  for (const node of sortedNodes) {
    if (node.attributes.disabled === true) continue;

    const sortedActions = [...node.actions].sort(compareCodeUnits);
    for (const actionName of sortedActions) {
      if (
        !isSafeExplorableCall({
          environment,
          actionName,
          targetNode: node
        })
      ) {
        continue;
      }

      const decl = environment.actions[actionName];
      const declaredSafety: ActionSafetyLevel = decl?.returns === "data" ? "read_only" : "reversible";
      const safety = resolveEffectiveSafety(declaredSafety, actionName, environment, knowledgeBase);
      if (safety === "lasting") continue;

      const probeKey = buildSafeProbeKey(
        workingMemory.stateSignature,
        actionName,
        node.nodeId,
        EMPTY_PARAMS
      );
      if (triedProbeKeys.has(probeKey) || seenProbeKeys.has(probeKey)) {
        continue;
      }
      seenProbeKeys.add(probeKey);

      const isReadOnly = safety === "read_only";
      const actionKey = buildActionKey(actionName, node.nodeId, EMPTY_PARAMS);

      candidates.push({
        isReadOnly,
        candidate: {
          action: actionName,
          targetNodeId: node.nodeId,
          params: EMPTY_PARAMS,
          safety,
          actionKey,
          probeKey,
          rationale: `Fail-closed safe probe on explorable non-lasting action "${actionName}" targeting node "${node.nodeId}".`
        }
      });
    }
  }

  const sortedEnvActions = Object.keys(environment.actions).sort(compareCodeUnits);
  for (const actionName of sortedEnvActions) {
    const decl = environment.actions[actionName];
    if (decl === undefined) continue;
    if (!decl.params.safeParse({}).success) continue;
    if (
      !isSafeExplorableCall({
        environment,
        actionName
      })
    ) {
      continue;
    }

    const safety = resolveEffectiveSafety(decl.returns === "data" ? "read_only" : "reversible", actionName, environment, knowledgeBase);
    if (safety === "lasting") continue;

    const probeKey = buildSafeProbeKey(
      workingMemory.stateSignature,
      actionName,
      undefined,
      EMPTY_PARAMS
    );
    if (triedProbeKeys.has(probeKey) || seenProbeKeys.has(probeKey)) {
      continue;
    }
    seenProbeKeys.add(probeKey);

    const isReadOnly = safety === "read_only";
    const actionKey = buildActionKey(actionName, undefined, EMPTY_PARAMS);

    candidates.push({
      isReadOnly,
      candidate: {
        action: actionName,
        params: EMPTY_PARAMS,
        safety,
        actionKey,
        probeKey,
        rationale: `Fail-closed safe probe on targetless explorable non-lasting action "${actionName}".`
      }
    });
  }

  if (candidates.length === 0) {
    return undefined;
  }

  candidates.sort((left, right) => {
    if (left.isReadOnly !== right.isReadOnly) {
      return left.isReadOnly ? -1 : 1;
    }
    const byAction = compareCodeUnits(left.candidate.action, right.candidate.action);
    if (byAction !== 0) return byAction;
    return compareCodeUnits(left.candidate.targetNodeId ?? "", right.candidate.targetNodeId ?? "");
  });

  return candidates[0]?.candidate;
}
