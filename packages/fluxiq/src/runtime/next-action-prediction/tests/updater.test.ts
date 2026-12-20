import { describe, expect, it } from "vitest";
import {
  PREDICTION_INITIAL_CONFIDENCE,
  PREDICTION_MAX_ALTERNATIVES,
  PREDICTION_MAX_RECENT_EDITS,
  applyManualPredictionEdit,
  computeActionKey,
  recordPredictionHit,
  recordPredictionMiss,
  recordPredictionOverride,
  seedPredictionEntry
} from "../index.ts";

const ACTION_A = { toolId: "env.view", actionId: "open", params: { tab: { $literal: "a" } } };
const ACTION_B = { toolId: "env.view", actionId: "open", params: { tab: { $literal: "b" } } };
const ACTION_C = { toolId: "env.view", actionId: "open", params: { tab: { $literal: "c" } } };
const ACTION_D = { toolId: "env.view", actionId: "open", params: { tab: { $literal: "d" } } };
const ACTION_E = { toolId: "env.view", actionId: "open", params: { tab: { $literal: "e" } } };

function seed() {
  return seedPredictionEntry({
    environmentId: "env.1",
    matchTier: "settled",
    stateSignature: "state_1",
    intentKey: "intent_1",
    predictedAction: ACTION_A,
    preconditions: { requiredNodes: [] },
    nowMs: 1_000
  });
}

describe("next-action prediction updater", () => {
  it("seeds with Beta(1,1) prior and updates EWMA confidence, streak, savings, and post-state hashes on hit", () => {
    const seeded = seed();
    expect(seeded.stats.hits).toBe(1);
    expect(seeded.stats.ewmaConfidence).toBe(PREDICTION_INITIAL_CONFIDENCE);
    expect(seeded.version).toBe(1);

    const hitOne = recordPredictionHit(seeded, {
      ewmaAlpha: 0.25,
      nowMs: 2_000,
      speculative: true,
      latencySavedMs: 400,
      costSavedUsd: 0.02,
      afterCoarseHash: "coarse_after",
      afterSettledHash: "settled_after"
    });
    expect(hitOne.stats.hits).toBe(2);
    expect(hitOne.stats.streak).toBe(2);
    expect(hitOne.stats.ewmaConfidence).toBeCloseTo(0.625, 6);
    expect(hitOne.stats.speculativeExecuted).toBe(1);
    expect(hitOne.stats.speculativeSucceeded).toBe(1);
    expect(hitOne.stats.avgLatencySavedMs).toBeCloseTo(400, 6);
    expect(hitOne.stats.avgCostSavedUsd).toBeCloseTo(0.02, 6);
    expect(hitOne.preconditions.expectedAfterCoarseHash).toBe("coarse_after");
    expect(hitOne.preconditions.expectedAfterSettledHash).toBe("settled_after");
    // Input entry remains immutable.
    expect(seeded.stats.hits).toBe(1);
  });

  it("decays primary on override, caps alternatives at 3, and promotes after overtaking with >= 2 hits", () => {
    const seeded = seed();
    const firstOverride = recordPredictionOverride(seeded, {
      actualAction: ACTION_B,
      source: "llm",
      ewmaAlpha: 0.25,
      nowMs: 2_000
    });
    expect(firstOverride.promoted).toBe(false);
    expect(firstOverride.entry.predictedActionKey).toBe(computeActionKey(ACTION_A));
    expect(firstOverride.entry.stats.ewmaConfidence).toBeCloseTo(0.375, 6);
    expect(firstOverride.entry.stats.overrides).toBe(1);
    expect(firstOverride.entry.stats.streak).toBe(0);
    expect(firstOverride.entry.alternatives).toHaveLength(1);

    const secondOverride = recordPredictionOverride(firstOverride.entry, {
      actualAction: ACTION_B,
      source: "flow",
      ewmaAlpha: 0.25,
      nowMs: 3_000
    });
    expect(secondOverride.promoted).toBe(true);
    expect(secondOverride.entry.predictedActionKey).toBe(computeActionKey(ACTION_B));
    expect(secondOverride.entry.stats.hits).toBe(2);
    expect(secondOverride.entry.stats.ewmaConfidence).toBeCloseTo(0.625, 6);
    expect(secondOverride.entry.version).toBe(2);
    expect(secondOverride.entry.recentEdits.at(-1)).toEqual({
      atMs: 3_000,
      source: "flow",
      fromActionKey: computeActionKey(ACTION_A),
      toActionKey: computeActionKey(ACTION_B),
      reason: "override_promoted"
    });
    expect(secondOverride.entry.alternatives.some((alt) => alt.actionKey === computeActionKey(ACTION_A))).toBe(true);

    let current = secondOverride.entry;
    for (const [index, action] of [ACTION_C, ACTION_D, ACTION_E].entries()) {
      current = recordPredictionOverride(current, {
        actualAction: action,
        source: "llm",
        ewmaAlpha: 0.25,
        nowMs: 4_000 + index
      }).entry;
    }
    expect(current.alternatives).toHaveLength(PREDICTION_MAX_ALTERNATIVES);
  });

  it("applies miss decay and caps recentEdits ring buffer at 5 entries", () => {
    let current = seed();
    for (let i = 0; i < 7; i += 1) {
      current = recordPredictionMiss(current, {
        decayOnMiss: 0.5,
        nowMs: 2_000 + i,
        speculative: true
      });
    }
    expect(current.stats.misses).toBe(7);
    expect(current.stats.speculativeExecuted).toBe(7);
    expect(current.stats.speculativeSucceeded).toBe(0);
    expect(current.stats.streak).toBe(0);
    expect(current.stats.ewmaConfidence).toBeCloseTo(0.5 * 0.5 ** 7, 10);
    expect(current.recentEdits).toHaveLength(PREDICTION_MAX_RECENT_EDITS);
    expect(current.recentEdits.every((edit) => edit.reason === "miss_decay")).toBe(true);
  });

  it("applies manual edits, bumps version, and deduplicates the edited action from alternatives", () => {
    const withAlt = recordPredictionOverride(seed(), {
      actualAction: ACTION_B,
      source: "llm",
      ewmaAlpha: 0.25,
      nowMs: 2_000
    }).entry;
    const edited = applyManualPredictionEdit(withAlt, ACTION_B, 5_000);
    expect(edited.predictedActionKey).toBe(computeActionKey(ACTION_B));
    expect(edited.version).toBe(withAlt.version + 1);
    expect(edited.alternatives.some((alt) => alt.actionKey === computeActionKey(ACTION_B))).toBe(false);
    expect(edited.recentEdits.at(-1)).toEqual({
      atMs: 5_000,
      source: "manual",
      fromActionKey: computeActionKey(ACTION_A),
      toActionKey: computeActionKey(ACTION_B),
      reason: "manual_edit"
    });
  });
});
