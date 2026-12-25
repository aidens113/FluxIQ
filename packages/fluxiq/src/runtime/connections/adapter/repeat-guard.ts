import { buildActionKey } from "../planner/index.ts";
import type {
  SymbolicRepeatCheckInput,
  SymbolicRepeatEntry,
  SymbolicRepeatGuard,
  SymbolicRepeatGuardConfig,
  SymbolicRepeatGuardVerdict,
  SymbolicRepeatRecordInput
} from "./types.ts";

/** Extended repeat-guard check input carrying optional drill-down progress state. */
export type ProgressAwareRepeatCheckInput = SymbolicRepeatCheckInput & {
  readonly visitedItemIds?: ReadonlySet<string>;
  readonly isDrillDownReturn?: boolean;
};

/** Extended repeat-guard record input capturing drill-down progress at the transition step. */
export type ProgressAwareRepeatRecordInput = SymbolicRepeatRecordInput & {
  readonly visitedItemIds?: ReadonlySet<string>;
};

/** Stateful repeat-policy guard supporting drill-down progress checks. */
export type ProgressAwareSymbolicRepeatGuard = Omit<SymbolicRepeatGuard, "check" | "record"> & {
  readonly check: (input: ProgressAwareRepeatCheckInput) => SymbolicRepeatGuardVerdict;
  readonly record: (input: ProgressAwareRepeatRecordInput) => void;
};

function hasNewVisitedItems(
  prior: ReadonlySet<string> | undefined,
  current: ReadonlySet<string> | undefined
): boolean {
  if (current === undefined || current.size === 0) return false;
  if (prior === undefined || prior.size === 0) return true;
  for (const itemId of current) {
    if (!prior.has(itemId)) return true;
  }
  return false;
}

/**
 * Creates a deterministic repeat-policy guard enforcing FluxIQ's `repeatPolicy` invariants:
 * - Refuses exact same `action + target + params` repeats on an unchanged `stateSignature`
 *   unless the environment explicitly marks `action.repeatable === true`.
 * - Detects short cycles returning to an already-executed `(stateSignature, actionKey)` pair,
 *   while permitting forward drill-down returns when `visitedItemIds` grew since the prior visit.
 * - Records the exact refusal reason with zero silent symptom caps.
 */
export function createSymbolicRepeatGuard(
  config: SymbolicRepeatGuardConfig = {}
): ProgressAwareSymbolicRepeatGuard {
  const detectShortCycles = config.detectShortCycles !== false;
  const allowRepeatableActions = config.allowRepeatableActions !== false;
  const recorded: SymbolicRepeatEntry[] = [];
  const visitedByEntryIndex: (ReadonlySet<string> | undefined)[] = [];

  function check(input: ProgressAwareRepeatCheckInput): SymbolicRepeatGuardVerdict {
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
        const priorVisited = visitedByEntryIndex[index];
        if (hasNewVisitedItems(priorVisited, input.visitedItemIds)) {
          continue;
        }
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

  function record(input: ProgressAwareRepeatRecordInput): void {
    const { visitedItemIds, ...baseInput } = input;
    const actionKey = buildActionKey(baseInput.action, baseInput.targetNodeId, baseInput.params);
    recorded.push({
      ...baseInput,
      actionKey
    });
    visitedByEntryIndex.push(
      visitedItemIds !== undefined ? new Set<string>(visitedItemIds) : undefined
    );
  }

  function entries(): readonly SymbolicRepeatEntry[] {
    return [...recorded];
  }

  return { check, record, entries };
}
