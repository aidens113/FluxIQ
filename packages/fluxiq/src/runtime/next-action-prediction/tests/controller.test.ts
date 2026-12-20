import { environmentPrepareHintSchema, type EnvironmentPrepareHint } from "@fluxiq/contracts/environment-nodes";
import { fluxNodePredictionSummarySchema } from "@fluxiq/contracts/fluxnode";
import { describe, expect, it, vi } from "vitest";
import {
  computeActionKey,
  computeCoarseStateSignature,
  computeIntentKey,
  computeSettledStateSignature,
  createNextActionPredictionController,
  type PredictionActionTemplate,
  type PredictionIntentContext,
  type PredictionLookupQuery,
  type PredictionStateSnapshot,
  type PredictionStorePort,
  type PredictionTransitionEntry,
  type PredictionWriteRequest
} from "../index.ts";

function createMemoryStorePort(): PredictionStorePort & { readonly entries: Map<string, PredictionTransitionEntry> } {
  const entries = new Map<string, PredictionTransitionEntry>();
  return {
    entries,
    async lookup(query: PredictionLookupQuery) {
      if (query.settledStateSignature) {
        const hit = [...entries.values()].find(
          (entry) =>
            entry.matchTier === "settled" &&
            entry.stateSignature === query.settledStateSignature &&
            entry.intentKey === query.intentKey
        );
        if (hit) return { entry: structuredClone(hit), matchTier: "settled" };
      }
      if (query.coarseStateSignature) {
        const hit = [...entries.values()].find(
          (entry) =>
            entry.matchTier === "coarse" &&
            entry.stateSignature === query.coarseStateSignature &&
            entry.intentKey === query.intentKey
        );
        if (hit) return { entry: structuredClone(hit), matchTier: "coarse" };
      }
      return undefined;
    },
    async upsert(input: PredictionWriteRequest) {
      entries.set(input.entry.key, structuredClone(input.entry));
      return structuredClone(input.entry);
    },
    async get(_projectId, _taskId, key) {
      const hit = entries.get(key);
      return hit ? structuredClone(hit) : undefined;
    },
    async put(input: PredictionWriteRequest) {
      entries.set(input.entry.key, structuredClone(input.entry));
      return structuredClone(input.entry);
    },
    async delete(_projectId, _taskId, key) {
      return entries.delete(key);
    },
    async reset() {
      entries.clear();
    },
    async list() {
      return [...entries.values()].map((entry) => structuredClone(entry));
    },
    async drained() {
      return undefined;
    }
  };
}

const SNAPSHOT: PredictionStateSnapshot = {
  routeDigest: "route_home",
  availableActions: ["open"],
  lastNodeRole: "menu",
  lastNodeStatus: "ready",
  nodes: [{ identityDigest: "node_1", actions: ["open"], attrs: { section: "main" } }]
};

const COARSE_INCOMPLETE: PredictionStateSnapshot = {
  routeDigest: "route_home",
  availableActions: ["open"],
  lastNodeRole: "menu",
  lastNodeStatus: "ready",
  incomplete: true
};

const INTENT: PredictionIntentContext = {
  lastToolId: "env.menu",
  lastActionId: "focus",
  lastResultCode: "ok",
  lastEffectApplied: false
};

const ACTION_OPEN: PredictionActionTemplate = {
  toolId: "env.menu",
  actionId: "open",
  params: { target: { $ref: "node_1" }, label: { $literal: "overview" } }
};

const ACTION_ALT: PredictionActionTemplate = {
  toolId: "env.menu",
  actionId: "open",
  params: { target: { $ref: "node_1" }, label: { $literal: "details" } }
};

describe("next-action prediction controller", () => {
  it("performs zero store lookups, writes, or hints in off mode", async () => {
    const store = createMemoryStorePort();
    const lookupSpy = vi.spyOn(store, "lookup");
    const upsertSpy = vi.spyOn(store, "upsert");
    const emitPrepareHint = vi.fn();
    const controller = createNextActionPredictionController({
      mode: "off",
      store,
      environmentId: "env.1",
      projectId: "proj.1",
      taskId: "task.1",
      emitPrepareHint
    });

    await expect(controller.onStateProgress(COARSE_INCOMPLETE, INTENT)).resolves.toBeUndefined();
    await expect(
      controller.trySpeculate(
        SNAPSHOT,
        INTENT,
        () => ({ action: { returns: "data", speculative: true }, mutates: false }),
        () => ({ ok: true, params: {}, targetIdentityDigests: [] })
      )
    ).resolves.toBeNull();
    await expect(controller.recordActualChoice(SNAPSHOT, INTENT, ACTION_OPEN, "llm")).resolves.toBeUndefined();
    expect(lookupSpy).not.toHaveBeenCalled();
    expect(upsertSpy).not.toHaveBeenCalled();
    expect(emitPrepareHint).not.toHaveBeenCalled();
    expect(fluxNodePredictionSummarySchema.parse(controller.getSummary()).mode).toBe("off");
  });

  it("learns hits, overrides, and promotions in shadow mode without hints or speculation, and skips secrets", async () => {
    const store = createMemoryStorePort();
    const emitPrepareHint = vi.fn();
    const controller = createNextActionPredictionController({
      mode: "shadow",
      store,
      environmentId: "env.1",
      projectId: "proj.1",
      taskId: "task.1",
      emitPrepareHint,
      now: () => 1_000
    });

    // Cold seed.
    await controller.recordActualChoice(SNAPSHOT, INTENT, ACTION_OPEN, "llm");
    // Hit on progress + actual choice.
    const found = await controller.onStateProgress(COARSE_INCOMPLETE, INTENT);
    expect(found?.matchTier).toBe("coarse");
    await controller.recordActualChoice(SNAPSHOT, INTENT, ACTION_OPEN, "llm");
    // Two overrides promote ACTION_ALT.
    await controller.onStateProgress(COARSE_INCOMPLETE, INTENT);
    await controller.recordActualChoice(SNAPSHOT, INTENT, ACTION_ALT, "flow");
    await controller.onStateProgress(COARSE_INCOMPLETE, INTENT);
    const afterPromotion = await controller.recordActualChoice(SNAPSHOT, INTENT, ACTION_ALT, "flow");
    expect(afterPromotion?.predictedActionKey).toBe(computeActionKey(ACTION_ALT));
    // Secret choice is never persisted.
    const countBefore = store.entries.size;
    await expect(
      controller.recordActualChoice(
        SNAPSHOT,
        { lastToolId: "env.auth" },
        { toolId: "env.auth", params: { code: { $literal: "9999" } } },
        "llm",
        undefined,
        undefined,
        { secretParamNames: ["code"] }
      )
    ).resolves.toBeUndefined();
    expect(store.entries.size).toBe(countBefore);
    expect(emitPrepareHint).not.toHaveBeenCalled();

    const summary = fluxNodePredictionSummarySchema.parse(controller.getSummary());
    expect(summary.mode).toBe("shadow");
    expect(summary.totalDecisions).toBe(5);
    expect(summary.predicted).toBe(3);
    expect(summary.hits).toBe(1);
    expect(summary.overrides).toBe(2);
    expect(summary.editsPromoted).toBeGreaterThanOrEqual(1);
    expect(summary.speculativeExecuted).toBe(0);
    expect(summary.prepHintsEmitted).toBe(0);
  });

  it("emits non-blocking prepare hints in speculate_prep even if the listener throws, rejects, or hangs", async () => {
    const store = createMemoryStorePort();
    const hints: EnvironmentPrepareHint[] = [];
    const seeder = createNextActionPredictionController({
      mode: "shadow",
      store,
      environmentId: "env.1",
      projectId: "proj.1",
      taskId: "task.1",
      now: () => 5_000
    });
    await seeder.recordActualChoice(SNAPSHOT, INTENT, ACTION_OPEN, "flow");

    const okController = createNextActionPredictionController({
      mode: "speculate_prep",
      store,
      environmentId: "env.1",
      projectId: "proj.1",
      taskId: "task.1",
      now: () => 5_100,
      emitPrepareHint: (hint) => {
        hints.push(hint);
      }
    });
    await okController.onStateProgress(COARSE_INCOMPLETE, INTENT);
    expect(hints).toHaveLength(1);
    const parsedHint = environmentPrepareHintSchema.parse(hints[0]);
    expect(parsedHint.predictedAction).toBe("env.menu.open");
    expect(parsedHint.targetIdentityDigests).toEqual(["node_1"]);
    expect(parsedHint.matchTier).toBe("coarse");
    expect(okController.getSummary().prepHintsEmitted).toBe(1);

    const throwingController = createNextActionPredictionController({
      mode: "speculate_prep",
      store,
      environmentId: "env.1",
      projectId: "proj.1",
      taskId: "task.1",
      emitPrepareHint: () => {
        throw new Error("sync boom");
      }
    });
    await expect(throwingController.onStateProgress(COARSE_INCOMPLETE, INTENT)).resolves.toBeDefined();

    const hangingController = createNextActionPredictionController({
      mode: "speculate_prep",
      store,
      environmentId: "env.1",
      projectId: "proj.1",
      taskId: "task.1",
      emitPrepareHint: () => new Promise<void>(() => undefined)
    });
    await expect(hangingController.onStateProgress(COARSE_INCOMPLETE, INTENT)).resolves.toBeDefined();

    const rejectingController = createNextActionPredictionController({
      mode: "speculate_prep",
      store,
      environmentId: "env.1",
      projectId: "proj.1",
      taskId: "task.1",
      emitPrepareHint: () => Promise.reject(new Error("async boom"))
    });
    await expect(rejectingController.onStateProgress(COARSE_INCOMPLETE, INTENT)).resolves.toBeDefined();
  });

  it("downgrades speculate_exec to speculate_prep in explore mode when allowInExplore is false", async () => {
    const store = createMemoryStorePort();
    const controller = createNextActionPredictionController({
      mode: "speculate_exec",
      policy: { allowInExplore: false, minConfidence: 0.5, minObservations: 1 },
      store,
      environmentId: "env.1",
      projectId: "proj.1",
      taskId: "task.1",
      isExploreMode: true,
      now: () => 1_000
    });
    expect(controller.effectiveMode).toBe("speculate_prep");
    await controller.recordActualChoice(SNAPSHOT, INTENT, ACTION_OPEN, "flow");
    await expect(
      controller.trySpeculate(
        SNAPSHOT,
        INTENT,
        () => ({ action: { returns: "data", speculative: true }, mutates: false }),
        () => ({ ok: true, params: { target: "live_1" }, targetIdentityDigests: ["node_1"] })
      )
    ).resolves.toBeNull();
    expect(controller.getSummary().mode).toBe("speculate_prep");
  });

  it("executes eligible speculation, tracks savings, and decays plus sets round cooldown on miss", async () => {
    const store = createMemoryStorePort();
    const controller = createNextActionPredictionController({
      mode: "speculate_exec",
      policy: { minConfidence: 0.85, minObservations: 5, ewmaAlpha: 0.3, decayOnMiss: 0.5 },
      store,
      environmentId: "env.1",
      projectId: "proj.1",
      taskId: "task.1",
      now: () => 10_000
    });

    for (let i = 0; i < 6; i += 1) {
      await controller.recordActualChoice(SNAPSHOT, INTENT, ACTION_OPEN, "flow", undefined, undefined, {
        afterCoarseHash: "after_c",
        afterSettledHash: "after_s"
      });
    }

    // Coarse signature alone never authorizes speculative execution.
    expect(computeCoarseStateSignature(COARSE_INCOMPLETE)).not.toBe(computeSettledStateSignature(SNAPSHOT));
    expect(computeIntentKey(INTENT)).toMatch(/^[a-f0-9]{64}$/u);

    // Refuses unsafe action.
    await expect(
      controller.trySpeculate(
        SNAPSHOT,
        INTENT,
        () => ({ action: { returns: "view", lasting: "delete" }, mutates: true }),
        () => ({ ok: true, params: { target: "live_1" }, targetIdentityDigests: ["node_1"] })
      )
    ).resolves.toBeNull();

    // Clears eligible action.
    const candidate = await controller.trySpeculate(
      SNAPSHOT,
      INTENT,
      () => ({ action: { returns: "data", speculative: false }, mutates: false }),
      () => ({ ok: true, params: { target: "live_1", label: "overview" }, targetIdentityDigests: ["node_1"] })
    );
    expect(candidate).not.toBeNull();
    expect(candidate?.action).toEqual({
      toolId: "env.menu",
      actionId: "open",
      params: { target: "live_1", label: "overview" }
    });

    // Clean speculative success records savings.
    await controller.recordSpeculativeOutcome({
      entryKey: candidate!.entryKey,
      succeeded: true,
      afterCoarseHash: "after_c",
      afterSettledHash: "after_s",
      latencySavedMs: 320,
      costSavedUsd: 0.015
    });

    // Unexpected post-state mismatch triggers miss decay and round cooldown.
    const secondCandidate = await controller.trySpeculate(
      SNAPSHOT,
      INTENT,
      () => ({ action: { returns: "data", speculative: false }, mutates: false }),
      () => ({ ok: true, params: { target: "live_1", label: "overview" }, targetIdentityDigests: ["node_1"] })
    );
    expect(secondCandidate).not.toBeNull();
    const decayed = await controller.recordSpeculativeOutcome({
      entryKey: secondCandidate!.entryKey,
      succeeded: true,
      afterSettledHash: "unexpected_hash"
    });
    expect(decayed?.stats.misses).toBe(1);
    expect(decayed?.stats.ewmaConfidence).toBeLessThan(0.5);

    // Cooldown prevents re-speculating on the same state+intent in this round.
    await expect(
      controller.trySpeculate(
        SNAPSHOT,
        INTENT,
        () => ({ action: { returns: "data", speculative: false }, mutates: false }),
        () => ({ ok: true, params: { target: "live_1", label: "overview" }, targetIdentityDigests: ["node_1"] })
      )
    ).resolves.toBeNull();

    await controller.flush();
    const summary = fluxNodePredictionSummarySchema.parse(controller.getSummary());
    expect(summary.speculativeExecuted).toBe(2);
    expect(summary.speculativeSucceeded).toBe(1);
    expect(summary.speculativeFallbacks).toBe(1);
    expect(summary.estimatedLlmCallsSaved).toBe(1);
    expect(summary.estimatedLatencySavedMs).toBeCloseTo(320, 6);
    expect(summary.estimatedCostSavedUsd).toBeCloseTo(0.015, 6);
  });
});
