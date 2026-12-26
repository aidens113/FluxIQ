import { PASSIVE_PROBE_ACTIONS } from "../knowledge-gap/index.ts";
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
const NON_CONTIGUOUS_REPEAT_LIMIT = 3;

function isPassiveProbeEntry(
  entry: SymbolicRepeatEntry,
  environment: ProgressAwareRepeatCheckInput["environment"]
): boolean {
  if (PASSIVE_PROBE_ACTIONS.has(entry.action.toLowerCase())) {
    return true;
  }
  if (entry.dataReturned === undefined && entry.beforeStateSignature === entry.afterStateSignature) {
    const actionDef = Object.hasOwn(environment.actions, entry.action)
      ? environment.actions[entry.action]
      : undefined;
    if (actionDef?.returns === "data") return true;
  }
  return false;
}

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
 *   across the last 4 non-passive transitions even when `stateSignature` changes on each step or
 *   passive observation probes intervene, provided neither action is repeatable, none of the 4
 *   steps returned data, and `visitedItemIds` did not grow.
 * - Detects non-contiguous or single-key no-progress repeats when the same non-repeatable
 *   `actionKey` has already been attempted 3+ times since the last data-returning step or
 *   `visitedItemIds` growth (ignoring passive observation probes), regardless of whether 1 or
 *   2+ distinct action keys were tried.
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

    const isIncomingPassive = PASSIVE_PROBE_ACTIONS.has(input.action.toLowerCase());
    if (detectShortCycles && !isRepeatable && !isIncomingPassive) {
      const nonPassiveTail: Array<{
        readonly entry: SymbolicRepeatEntry;
        readonly visited: ReadonlySet<string> | undefined;
      }> = [];
      for (
        let index = recorded.length - 1;
        index >= 0 && nonPassiveTail.length < ALTERNATING_OSCILLATION_WINDOW;
        index -= 1
      ) {
        const entry = recorded[index];
        if (entry === undefined) continue;
        if (isPassiveProbeEntry(entry, input.environment)) continue;
        if (entry.dataReturned !== undefined) break;
        nonPassiveTail.push({ entry, visited: visitedByEntryIndex[index] });
      }
      if (nonPassiveTail.length === ALTERNATING_OSCILLATION_WINDOW) {
        const e0 = nonPassiveTail[3]!;
        const e1 = nonPassiveTail[2]!;
        const e2 = nonPassiveTail[1]!;
        const e3 = nonPassiveTail[0]!;
        if (
          e0.entry.actionKey === actionKey &&
          e2.entry.actionKey === actionKey &&
          e1.entry.actionKey === e3.entry.actionKey &&
          e1.entry.actionKey !== actionKey &&
          !isActionRepeatable(input.environment, e1.entry.action, allowRepeatableActions) &&
          !hasVisitedGrowthAcrossWindow(
            [e0.visited, e1.visited, e2.visited, e3.visited],
            input.visitedItemIds
          )
        ) {
          return {
            allowed: false,
            code: "short_cycle_detected",
            reason: `Refused alternating 2-target oscillation: "${input.action}" on target "${input.targetNodeId ?? "view"}" repeats "${actionKey}" <-> "${e1.entry.actionKey}" across the last 4 non-passive non-repeatable transitions (starting at index ${String(e0.entry.stepIndex)}) with no returned data and no visited-item progress.`,
            priorStepIndex: e0.entry.stepIndex,
            actionKey,
            stateSignature: input.stateSignature
          };
        }
      }

      let baselineVisited: ReadonlySet<string> | undefined;
      let sameKeyAttempts = 0;
      let firstPriorStepIndex: number | undefined;
      const distinctActionKeys = new Set<string>();
      for (let index = 0; index < recorded.length; index += 1) {
        const entry = recorded[index];
        if (entry === undefined) continue;
        if (isPassiveProbeEntry(entry, input.environment)) continue;
        const entryVisited = visitedByEntryIndex[index];
        if (entry.dataReturned !== undefined) {
          sameKeyAttempts = 0;
          firstPriorStepIndex = undefined;
          distinctActionKeys.clear();
          if (entryVisited !== undefined) baselineVisited = entryVisited;
          continue;
        }
        if (hasNewVisitedItems(baselineVisited, entryVisited)) {
          sameKeyAttempts = 0;
          firstPriorStepIndex = undefined;
          distinctActionKeys.clear();
          baselineVisited = entryVisited;
        } else if (baselineVisited === undefined && entryVisited !== undefined) {
          baselineVisited = entryVisited;
        }
        if (isActionRepeatable(input.environment, entry.action, allowRepeatableActions)) continue;
        distinctActionKeys.add(entry.actionKey);
        if (entry.actionKey === actionKey) {
          sameKeyAttempts += 1;
          if (firstPriorStepIndex === undefined) {
            firstPriorStepIndex = entry.stepIndex;
          }
        }
      }
      if (
        !hasNewVisitedItems(baselineVisited, input.visitedItemIds) &&
        sameKeyAttempts >= NON_CONTIGUOUS_REPEAT_LIMIT &&
        firstPriorStepIndex !== undefined
      ) {
        return {
          allowed: false,
          code: "short_cycle_detected",
          reason:
            distinctActionKeys.size >= 2
              ? `Refused non-contiguous no-progress repeat: "${input.action}" on target "${input.targetNodeId ?? "view"}" already attempted "${actionKey}" ${String(sameKeyAttempts)} times across ${String(distinctActionKeys.size)} non-repeatable action keys (since index ${String(firstPriorStepIndex)}) with no returned data and no visited-item progress.`
              : `Refused no-progress repeat: "${input.action}" on target "${input.targetNodeId ?? "view"}" already attempted "${actionKey}" ${String(sameKeyAttempts)} times (since index ${String(firstPriorStepIndex)}) with no returned data and no visited-item progress.`,
          priorStepIndex: firstPriorStepIndex,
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
