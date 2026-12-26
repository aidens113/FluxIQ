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

const ALTERNATING_OSCILLATION_WINDOW = 4;

function isActionRepeatable(
  environment: ProgressAwareRepeatCheckInput["environment"],
  action: string,
  allowRepeatableActions: boolean
): boolean {
  if (!allowRepeatableActions || !Object.hasOwn(environment.actions, action)) return false;
  return environment.actions[action]?.repeatable === true;
}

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

function hasVisitedGrowthAcrossWindow(
  priorSets: readonly (ReadonlySet<string> | undefined)[],
  incoming: ReadonlySet<string> | undefined
): boolean {
  const baseline = priorSets[0];
  for (let offset = 1; offset < priorSets.length; offset += 1) {
    if (hasNewVisitedItems(baseline, priorSets[offset])) return true;
  }
  return hasNewVisitedItems(baseline, incoming);
}

/**
 * Creates a deterministic repeat-policy guard enforcing FluxIQ's `repeatPolicy` invariants:
 * - Refuses exact same `action + target + params` repeats on an unchanged `stateSignature`
 *   unless the environment explicitly marks `action.repeatable === true`.
 * - Detects short cycles returning to an already-executed `(stateSignature, actionKey)` pair,
 *   while permitting forward drill-down returns when `visitedItemIds` grew since the prior visit.
 * - Detects strict alternating 2-target oscillations (`K1 -> K2 -> K1 -> K2 -> K1` with `K1 !== K2`)
 *   even when `stateSignature` changes on each step, provided neither action is repeatable, none
 *   of the 4 recorded steps returned data, and `visitedItemIds` did not grow.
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
    const isRepeatable = isActionRepeatable(input.environment, input.action, allowRepeatableActions);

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

    if (
      detectShortCycles &&
      !isRepeatable &&
      recorded.length >= ALTERNATING_OSCILLATION_WINDOW
    ) {
      const windowStart = recorded.length - ALTERNATING_OSCILLATION_WINDOW;
      const e0 = recorded[windowStart];
      const e1 = recorded[windowStart + 1];
      const e2 = recorded[windowStart + 2];
      const e3 = recorded[windowStart + 3];
      if (
        e0 !== undefined &&
        e1 !== undefined &&
        e2 !== undefined &&
        e3 !== undefined &&
        e0.actionKey === actionKey &&
        e2.actionKey === actionKey &&
        e1.actionKey === e3.actionKey &&
        e1.actionKey !== actionKey &&
        e0.dataReturned === undefined &&
        e1.dataReturned === undefined &&
        e2.dataReturned === undefined &&
        e3.dataReturned === undefined &&
        !isActionRepeatable(input.environment, e1.action, allowRepeatableActions) &&
        !hasVisitedGrowthAcrossWindow(
          [
            visitedByEntryIndex[windowStart],
            visitedByEntryIndex[windowStart + 1],
            visitedByEntryIndex[windowStart + 2],
            visitedByEntryIndex[windowStart + 3]
          ],
          input.visitedItemIds
        )
      ) {
        return {
          allowed: false,
          code: "short_cycle_detected",
          reason: `Refused alternating 2-target oscillation: "${input.action}" on target "${input.targetNodeId ?? "view"}" repeats "${actionKey}" <-> "${e1.actionKey}" across the last 4 consecutive non-repeatable transitions (starting at index ${String(e0.stepIndex)}) with no returned data and no visited-item progress.`,
          priorStepIndex: e0.stepIndex,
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
