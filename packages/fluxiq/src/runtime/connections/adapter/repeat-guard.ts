import { buildActionKey } from "../planner/index.ts";
import type {
  SymbolicRepeatCheckInput,
  SymbolicRepeatEntry,
  SymbolicRepeatGuard,
  SymbolicRepeatGuardConfig,
  SymbolicRepeatGuardVerdict,
  SymbolicRepeatRecordInput
} from "./types.ts";

/**
 * Creates a deterministic repeat-policy guard enforcing FluxIQ's `repeatPolicy` invariants:
 * - Refuses exact same `action + target + params` repeats on an unchanged `stateSignature`
 *   unless the environment explicitly marks `action.repeatable === true`.
 * - Detects short cycles returning to an already-executed `(stateSignature, actionKey)` pair.
 * - Records the exact refusal reason with zero silent symptom caps.
 */
export function createSymbolicRepeatGuard(
  config: SymbolicRepeatGuardConfig = {}
): SymbolicRepeatGuard {
  const detectShortCycles = config.detectShortCycles !== false;
  const allowRepeatableActions = config.allowRepeatableActions !== false;
  const recorded: SymbolicRepeatEntry[] = [];

  function check(input: SymbolicRepeatCheckInput): SymbolicRepeatGuardVerdict {
    const actionKey = buildActionKey(input.action, input.targetNodeId, input.params);
    const actionDef = Object.hasOwn(input.environment.actions, input.action)
      ? input.environment.actions[input.action]
      : undefined;
    const isRepeatable = allowRepeatableActions && actionDef?.repeatable === true;

    for (let index = recorded.length - 1; index >= 0; index -= 1) {
      const entry = recorded[index];
      if (entry === undefined) continue;
      if (entry.actionKey !== actionKey) continue;
      if (entry.beforeStateSignature !== input.stateSignature) continue;

      const stateUnchanged = entry.afterStateSignature === entry.beforeStateSignature;
      if (stateUnchanged) {
        if (isRepeatable) {
          return { allowed: true };
        }
        return {
          allowed: false,
          code: "exact_repeat_unchanged_state",
          reason: `Refused exact repeat of "${input.action}" on target "${input.targetNodeId ?? "view"}" at unchanged state "${input.stateSignature}" (already executed at index ${String(entry.stepIndex)} and action is not marked repeatable).`,
          priorStepIndex: entry.stepIndex,
          actionKey,
          stateSignature: input.stateSignature
        };
      }

      if (detectShortCycles) {
        return {
          allowed: false,
          code: "short_cycle_detected",
          reason: `Refused short cycle: "${input.action}" on target "${input.targetNodeId ?? "view"}" at state "${input.stateSignature}" already transitioned away at index ${String(entry.stepIndex)} and returned to the same state.`,
          priorStepIndex: entry.stepIndex,
          actionKey,
          stateSignature: input.stateSignature
        };
      }
    }

    return { allowed: true };
  }

  function record(input: SymbolicRepeatRecordInput): void {
    const actionKey = buildActionKey(input.action, input.targetNodeId, input.params);
    recorded.push({
      ...input,
      actionKey
    });
  }

  function entries(): readonly SymbolicRepeatEntry[] {
    return [...recorded];
  }

  return { check, record, entries };
}
