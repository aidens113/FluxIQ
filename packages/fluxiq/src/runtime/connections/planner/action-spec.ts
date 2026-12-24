import { serializeCanonicalJson } from "@fluxiq/contracts/connections";
import type {
  ActionSafetyLevel,
  FactTerm,
  GoalSelection,
  TransitionActionSpec
} from "@fluxiq/contracts/connections";
import type { JsonValue } from "@fluxiq/contracts/core";
import type { Environment } from "@fluxiq/contracts/environment-nodes";
import { substituteTerm } from "../inference/index.ts";
import type { Bindings } from "../inference/index.ts";
import { compareCodeUnits } from "../knowledge-base/index.ts";
import type { WorkingMemoryState } from "../working-memory/index.ts";
import type { ActionHistoryEntry, ResolvedSymbolicAction } from "./types.ts";

/** Builds a canonical action key used for deterministic cycle detection. */
export function buildActionKey(
  action: string,
  targetNodeId: string | undefined,
  params: Readonly<Record<string, JsonValue>>
): string {
  return `${action}::${targetNodeId ?? ""}::${serializeCanonicalJson(params)}`;
}

/** Checks whether `(stateSignature, goalId, actionKey)` was already attempted in history. */
export function isActionCycle(
  history: readonly ActionHistoryEntry[] | undefined,
  stateSignature: string,
  goalId: string,
  actionKey: string
): boolean {
  if (history === undefined || history.length === 0) return false;
  return history.some(
    (entry) =>
      entry.stateSignature === stateSignature &&
      entry.goalId === goalId &&
      entry.actionKey === actionKey
  );
}

/** Derives effective safety level, upgrading to `lasting` whenever the Environment declares one. */
export function resolveEffectiveSafety(
  declaredSafety: ActionSafetyLevel,
  actionName: string,
  environment: Environment | undefined
): ActionSafetyLevel {
  const envAction = environment?.actions[actionName];
  if (envAction?.lasting !== undefined) {
    return "lasting";
  }
  return declaredSafety;
}

function resolveParamTermValue(
  term: FactTerm,
  bindings: Bindings,
  inputBindings: Readonly<Record<string, JsonValue>>
): JsonValue | undefined {
  const substituted = substituteTerm(term, bindings);
  if (substituted.kind === "literal") return substituted.value;
  if (substituted.kind === "nodeId") return substituted.nodeId;
  if (Object.hasOwn(inputBindings, substituted.name)) {
    return inputBindings[substituted.name];
  }
  return undefined;
}

export type ResolveActionSpecResult =
  | { readonly ok: true; readonly resolved: ResolvedSymbolicAction }
  | { readonly ok: false; readonly detail: string };

/**
 * Resolves a rule's `TransitionActionSpec` against bound variables and working memory,
 * validating target existence, offered action availability, and disabled status.
 */
export function resolveActionSpec(
  actionSpec: TransitionActionSpec,
  bindings: Bindings,
  inputBindings: Readonly<Record<string, JsonValue>>,
  workingMemory: WorkingMemoryState,
  safety: ActionSafetyLevel,
  allowLasting: boolean
): ResolveActionSpecResult {
  let targetNodeId: string | undefined;

  if (actionSpec.target !== undefined) {
    const resolvedTarget = substituteTerm(actionSpec.target, bindings);
    if (resolvedTarget.kind !== "nodeId") {
      return {
        ok: false,
        detail: `Action "${actionSpec.action}" target did not resolve to a nodeId.`
      };
    }
    targetNodeId = resolvedTarget.nodeId;
    const node = workingMemory.nodes.get(targetNodeId);
    if (node === undefined) {
      return {
        ok: false,
        detail: `Target node "${targetNodeId}" is not present in working memory.`
      };
    }
    if (!node.actions.includes(actionSpec.action)) {
      return {
        ok: false,
        detail: `Target node "${targetNodeId}" does not offer action "${actionSpec.action}".`
      };
    }
    if (node.attributes.disabled === true) {
      return {
        ok: false,
        detail: `Target node "${targetNodeId}" is disabled.`
      };
    }
  }

  const resolvedParams: Record<string, JsonValue> = {};
  if (actionSpec.params !== undefined) {
    const sortedKeys = Object.keys(actionSpec.params).sort(compareCodeUnits);
    for (const key of sortedKeys) {
      const term = actionSpec.params[key];
      if (term === undefined) continue;
      const value = resolveParamTermValue(term, bindings, inputBindings);
      if (value === undefined) {
        return {
          ok: false,
          detail: `Action "${actionSpec.action}" parameter "${key}" could not be bound.`
        };
      }
      resolvedParams[key] = value;
    }
  }

  const frozenParams = Object.freeze(resolvedParams);
  const actionKey = buildActionKey(actionSpec.action, targetNodeId, frozenParams);
  const requiresPermission = safety === "lasting" && !allowLasting;

  return {
    ok: true,
    resolved: {
      action: actionSpec.action,
      ...(targetNodeId !== undefined ? { targetNodeId } : {}),
      params: frozenParams,
      safety,
      requiresPermission,
      actionKey
    }
  };
}

/** Compares two optional field values according to a `GoalSelection` ordering rule. */
export function compareSelectionValues(
  left: JsonValue | undefined,
  right: JsonValue | undefined,
  direction: GoalSelection["direction"]
): number {
  const mult = direction === "desc" ? -1 : 1;
  if (left === undefined && right === undefined) return 0;
  if (left === undefined) return 1;
  if (right === undefined) return -1;
  if (typeof left === "number" && typeof right === "number") {
    if (left === right) return 0;
    return (left < right ? -1 : 1) * mult;
  }
  return compareCodeUnits(String(left), String(right)) * mult;
}
