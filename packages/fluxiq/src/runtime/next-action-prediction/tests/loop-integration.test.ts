import { describe, expect, it, vi } from "vitest";
import type { EnvironmentPrepareHint } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject } from "../../../core/index.ts";
import { runAutomationStudioLlmEvidenceLoop, type AutomationStudioLlmEvidenceTool } from "../../llm/evidence-loop.ts";
import { createNextActionPredictionController } from "../controller.ts";
import { computeTransitionKey } from "../signature.ts";
import type { PredictionLoopHook } from "../loop-adapter.ts";
import type {
  PredictionActionTemplate,
  PredictionSafetyInput,
  PredictionStateSnapshot,
  PredictionStorePort,
  PredictionTransitionEntry
} from "../types.ts";

function createMemoryPredictionStore(): PredictionStorePort {
  const map = new Map<string, Map<string, PredictionTransitionEntry>>();
  const bucket = (projectId: string, taskId: string): Map<string, PredictionTransitionEntry> => {
    const key = JSON.stringify([projectId, taskId]);
    let found = map.get(key);
    if (!found) {
      found = new Map();
      map.set(key, found);
    }
    return found;
  };
  return {
    async lookup(query) {
      const store = bucket(query.projectId, query.taskId);
      if (query.settledStateSignature !== undefined) {
        const key = computeTransitionKey(query.environmentId, "settled", query.settledStateSignature, query.intentKey);
        const entry = store.get(key);
        if (entry) return { entry: structuredClone(entry), matchTier: "settled" };
      }
      if (query.coarseStateSignature !== undefined) {
        const key = computeTransitionKey(query.environmentId, "coarse", query.coarseStateSignature, query.intentKey);
        const entry = store.get(key);
        if (entry) return { entry: structuredClone(entry), matchTier: "coarse" };
      }
      return undefined;
    },
    async upsert(input) {
      bucket(input.projectId, input.taskId).set(input.entry.key, structuredClone(input.entry));
      return structuredClone(input.entry);
    },
    async get(projectId, taskId, key) {
      const entry = bucket(projectId, taskId).get(key);
      return entry ? structuredClone(entry) : undefined;
    },
    async put(input) {
      bucket(input.projectId, input.taskId).set(input.entry.key, structuredClone(input.entry));
      return structuredClone(input.entry);
    },
    async delete(projectId, taskId, key) {
      return bucket(projectId, taskId).delete(key);
    },
    async reset(projectId, taskId) {
      bucket(projectId, taskId).clear();
    },
    async list(projectId, taskId) {
      return [...bucket(projectId, taskId).values()].map((entry) => structuredClone(entry));
    },
    async drained() {
      return undefined;
    }
  };
}

function makeHook(options: {
  controller: ReturnType<typeof createNextActionPredictionController>;
  snapshot: (evidenceLen: number, incomplete?: boolean) => PredictionStateSnapshot;
  safetyByTool: Readonly<Record<string, Omit<PredictionSafetyInput, "stats" | "policy" | "inCooldown">>>;
}): PredictionLoopHook {
  return {
    controller: options.controller,
    snapshot: ({ evidence, incomplete }) => options.snapshot(evidence.length, incomplete),
    templateOf: ({ toolId, input }) => ({ toolId, params: input }),
    safetyOf: (action: PredictionActionTemplate) => options.safetyByTool[action.toolId],
    resolveTemplate: (template) => ({
      ok: true,
      params: structuredClone(template.params),
      targetIdentityDigests: []
    }),
    toToolInput: (candidate) => ({ toolId: candidate.action.toolId, input: candidate.action.params })
  };
}

const INSPECT_TOOL: AutomationStudioLlmEvidenceTool = {
  toolId: "inspect_view",
  description: "Read the current view.",
  effect: "observe",
  inputSchema: { type: "object" }
};

const SAFE_STEP_TOOL: AutomationStudioLlmEvidenceTool = {
  toolId: "step_preview",
  description: "Preview the next panel without lasting effects.",
  effect: "mutate",
  inputSchema: { type: "object" }
};

const ALT_STEP_TOOL: AutomationStudioLlmEvidenceTool = {
  toolId: "step_alt",
  description: "Take the alternative panel.",
  effect: "observe",
  inputSchema: { type: "object" }
};

const LASTING_TOOL: AutomationStudioLlmEvidenceTool = {
  toolId: "step_delete",
  description: "Delete a record permanently.",
  effect: "mutate",
  inputSchema: { type: "object" }
};

const CONSEQUENTIAL_TOOL: AutomationStudioLlmEvidenceTool = {
  toolId: "step_declared",
  description: "Action with declared consequences.",
  effect: "mutate",
  inputSchema: { type: "object" }
};

const UNMARKED_MUTATE_TOOL: AutomationStudioLlmEvidenceTool = {
  toolId: "step_unmarked",
  description: "Unmarked mutation.",
  effect: "mutate",
  inputSchema: { type: "object" }
};

const SAFETY_MAP: Readonly<Record<string, Omit<PredictionSafetyInput, "stats" | "policy" | "inCooldown">>> = {
  inspect_view: { action: { returns: "data" }, mutates: false },
  step_preview: { action: { returns: "view", speculative: true }, mutates: true },
  step_alt: { action: { returns: "data" }, mutates: false },
  step_delete: { action: { returns: "view", lasting: "delete", speculative: true }, mutates: true },
  step_declared: { action: { returns: "view", consequences: "declared", speculative: true }, mutates: true },
  step_unmarked: { action: { returns: "view" }, mutates: true }
};

const SNAPSHOT_BY_LEN = (evidenceLen: number, incomplete?: boolean): PredictionStateSnapshot => ({
  routeDigest: `route_${String(evidenceLen)}`,
  availableActions: ["inspect_view", "step_preview"],
  ...(incomplete ? { incomplete: true } : {})
});

const USAGE = { inputTokens: 10, outputTokens: 5, totalTokens: 15, estimatedCostUsd: 0.002 };

describe("evidence-loop next-action prediction integration", () => {
  it("mode 'off' leaves LLM execution untouched and writes nothing to the store", async () => {
    const store = createMemoryPredictionStore();
    const emitHint = vi.fn();
    const controller = createNextActionPredictionController({
      mode: "off",
      store,
      environmentId: "kiosk",
      taskId: "task-off",
      projectId: "proj-1",
      emitPrepareHint: emitHint
    });
    const decide = vi
      .fn()
      .mockResolvedValueOnce({ kind: "tool_call", callId: "c1", toolId: "inspect_view", input: {}, usage: USAGE })
      .mockResolvedValueOnce({ kind: "complete", result: { done: true }, usage: USAGE });
    const executeTool = vi.fn().mockResolvedValue({ ok: true, state: "ready" });

    const result = await runAutomationStudioLlmEvidenceLoop({
      tools: [INSPECT_TOOL],
      decide,
      executeTool,
      prediction: makeHook({ controller, snapshot: SNAPSHOT_BY_LEN, safetyByTool: SAFETY_MAP })
    });

    expect(result.ok).toBe(true);
    expect(decide).toHaveBeenCalledTimes(2);
    expect(emitHint).not.toHaveBeenCalled();
    expect(await store.list("proj-1", "task-off")).toHaveLength(0);
    expect(controller.getSummary()).toMatchObject({ mode: "off", totalDecisions: 0, speculativeExecuted: 0 });
  });

  it("mode 'shadow' learns a transition, detects overrides, edits and promotes the alternative", async () => {
    const store = createMemoryPredictionStore();
    const policy = { ewmaAlpha: 0.5, minConfidence: 0.85, minObservations: 2 };

    // Run 1: seeds inspect_view (confidence 0.5)
    {
      const controller = createNextActionPredictionController({
        mode: "shadow",
        policy,
        store,
        environmentId: "kiosk",
        taskId: "task-shadow",
        projectId: "proj-1"
      });
      const decide = vi
        .fn()
        .mockResolvedValueOnce({ kind: "tool_call", callId: "c1", toolId: "inspect_view", input: {}, usage: USAGE })
        .mockResolvedValueOnce({ kind: "complete", result: { done: true }, usage: USAGE });
      await runAutomationStudioLlmEvidenceLoop({
        tools: [INSPECT_TOOL, ALT_STEP_TOOL],
        decide,
        executeTool: async () => ({ ok: true }),
        prediction: makeHook({ controller, snapshot: SNAPSHOT_BY_LEN, safetyByTool: SAFETY_MAP })
      });
      await controller.flush();
    }

    // Run 2: hit on inspect_view
    let hitSummary: ReturnType<typeof createNextActionPredictionController>["getSummary"] extends () => infer R ? R : never;
    {
      const controller = createNextActionPredictionController({
        mode: "shadow",
        policy,
        store,
        environmentId: "kiosk",
        taskId: "task-shadow",
        projectId: "proj-1"
      });
      const decide = vi
        .fn()
        .mockResolvedValueOnce({ kind: "tool_call", callId: "c1", toolId: "inspect_view", input: {}, usage: USAGE })
        .mockResolvedValueOnce({ kind: "complete", result: { done: true }, usage: USAGE });
      await runAutomationStudioLlmEvidenceLoop({
        tools: [INSPECT_TOOL, ALT_STEP_TOOL],
        decide,
        executeTool: async () => ({ ok: true }),
        prediction: makeHook({ controller, snapshot: SNAPSHOT_BY_LEN, safetyByTool: SAFETY_MAP })
      });
      await controller.flush();
      hitSummary = controller.getSummary();
    }
    expect(hitSummary).toMatchObject({ mode: "shadow", predicted: 1, hits: 1, overrides: 0 });

    // Runs 3 & 4: override with step_alt twice so alternative overtakes & promotes
    let lastSummary = hitSummary;
    for (let run = 0; run < 2; run += 1) {
      const controller = createNextActionPredictionController({
        mode: "shadow",
        policy,
        store,
        environmentId: "kiosk",
        taskId: "task-shadow",
        projectId: "proj-1"
      });
      const decide = vi
        .fn()
        .mockResolvedValueOnce({ kind: "tool_call", callId: "c1", toolId: "step_alt", input: {}, usage: USAGE })
        .mockResolvedValueOnce({ kind: "complete", result: { done: true }, usage: USAGE });
      await runAutomationStudioLlmEvidenceLoop({
        tools: [INSPECT_TOOL, ALT_STEP_TOOL],
        decide,
        executeTool: async () => ({ ok: true }),
        prediction: makeHook({ controller, snapshot: SNAPSHOT_BY_LEN, safetyByTool: SAFETY_MAP })
      });
      await controller.flush();
      lastSummary = controller.getSummary();
    }

    expect(lastSummary.overrides).toBeGreaterThanOrEqual(1);
    expect(lastSummary.editsPromoted).toBeGreaterThanOrEqual(1);
    const entries = await store.list("proj-1", "task-shadow");
    const settled = entries.find((entry) => entry.matchTier === "settled");
    expect(settled?.predictedAction.toolId).toBe("step_alt");
    expect(settled?.recentEdits.some((edit) => edit.reason === "override_promoted")).toBe(true);
    expect(settled?.version).toBeGreaterThan(1);
  });

  it("mode 'speculate_prep' emits non-blocking coarse hints and ignores throwing prepare callbacks", async () => {
    const store = createMemoryPredictionStore();
    const policy = { prepMinConfidence: 0.4, ewmaAlpha: 0.5 };
    // Warm the coarse entry first in shadow mode
    {
      const warmer = createNextActionPredictionController({
        mode: "shadow",
        policy,
        store,
        environmentId: "kiosk",
        taskId: "task-prep",
        projectId: "proj-1"
      });
      const decide = vi
        .fn()
        .mockResolvedValueOnce({ kind: "tool_call", callId: "c1", toolId: "inspect_view", input: {}, usage: USAGE })
        .mockResolvedValueOnce({ kind: "complete", result: { done: true }, usage: USAGE });
      await runAutomationStudioLlmEvidenceLoop({
        tools: [INSPECT_TOOL],
        decide,
        executeTool: async () => ({ ok: true }),
        prediction: makeHook({ controller: warmer, snapshot: SNAPSHOT_BY_LEN, safetyByTool: SAFETY_MAP })
      });
      await warmer.flush();
    }

    const hints: EnvironmentPrepareHint[] = [];
    const controller = createNextActionPredictionController({
      mode: "speculate_prep",
      policy,
      store,
      environmentId: "kiosk",
      taskId: "task-prep",
      projectId: "proj-1",
      emitPrepareHint: (hint) => {
        hints.push(hint);
        throw new Error("prepare callback boom");
      }
    });
    const decide = vi
      .fn()
      .mockResolvedValueOnce({ kind: "tool_call", callId: "c1", toolId: "inspect_view", input: {}, usage: USAGE })
      .mockResolvedValueOnce({ kind: "complete", result: { done: true }, usage: USAGE });
    const result = await runAutomationStudioLlmEvidenceLoop({
      tools: [INSPECT_TOOL],
      decide,
      executeTool: async () => ({ ok: true }),
      // Mark incomplete: true to exercise coarseHash lookup!
      prediction: makeHook({
        controller,
        snapshot: (len) => SNAPSHOT_BY_LEN(len, true),
        safetyByTool: SAFETY_MAP
      })
    });
    await controller.flush();

    expect(result.ok).toBe(true);
    expect(decide).toHaveBeenCalledTimes(2);
    expect(hints).toHaveLength(1);
    expect(hints[0]?.matchTier).toBe("coarse");
    expect(hints[0]?.predictedAction).toBe("inspect_view");
    expect(controller.getSummary().prepHintsEmitted).toBe(1);
    expect(controller.getSummary().speculativeExecuted).toBe(0);
  });

  it("mode 'speculate_exec' skips input.decide on warmed safe speculative action and records savings", async () => {
    const store = createMemoryPredictionStore();
    const policy = { minConfidence: 0.75, minObservations: 2, ewmaAlpha: 0.5 };
    let nowMs = 1_000;
    const clock = () => nowMs;

    // Warm step_preview twice in shadow mode (0.5 -> 0.75, hits = 2)
    for (let i = 0; i < 2; i += 1) {
      const warmer = createNextActionPredictionController({
        mode: "shadow",
        policy,
        store,
        environmentId: "kiosk",
        taskId: "task-spec",
        projectId: "proj-1",
        now: clock
      });
      const decide = vi
        .fn()
        .mockImplementationOnce(async () => {
          nowMs += 120;
          return { kind: "tool_call", callId: "c1", toolId: "step_preview", input: { tab: "info" }, usage: USAGE };
        })
        .mockResolvedValueOnce({ kind: "complete", result: { done: true }, usage: USAGE });
      await runAutomationStudioLlmEvidenceLoop({
        tools: [SAFE_STEP_TOOL],
        decide,
        executeTool: async () => ({ kind: "llm_evidence_tool_execution", evidence: { ok: true, changed: true }, effectApplied: true }),
        prediction: makeHook({ controller: warmer, snapshot: SNAPSHOT_BY_LEN, safetyByTool: SAFETY_MAP })
      });
      await warmer.flush();
    }

    // Speculative run: step_preview executes WITHOUT calling input.decide!
    const controller = createNextActionPredictionController({
      mode: "speculate_exec",
      policy,
      store,
      environmentId: "kiosk",
      taskId: "task-spec",
      projectId: "proj-1",
      now: clock
    });
    const decide = vi
      .fn()
      .mockResolvedValueOnce({ kind: "complete", result: { done: true }, usage: USAGE });
    const executeTool = vi.fn().mockResolvedValue({ kind: "llm_evidence_tool_execution", evidence: { ok: true, changed: true }, effectApplied: true });

    const result = await runAutomationStudioLlmEvidenceLoop({
      tools: [SAFE_STEP_TOOL],
      decide,
      executeTool,
      prediction: makeHook({ controller, snapshot: SNAPSHOT_BY_LEN, safetyByTool: SAFETY_MAP })
    });
    await controller.flush();

    expect(result.ok).toBe(true);
    expect(executeTool).toHaveBeenCalledTimes(1);
    expect(executeTool.mock.calls[0]?.[0]).toMatchObject({
      callId: "spec.1",
      toolId: "step_preview",
      value: { tab: "info" }
    });
    // Only the completion call went to input.decide — step_preview cost 0 LLM calls!
    expect(decide).toHaveBeenCalledTimes(1);
    expect(controller.getSummary()).toMatchObject({
      mode: "speculate_exec",
      speculativeExecuted: 1,
      speculativeSucceeded: 1,
      speculativeFallbacks: 0,
      estimatedLlmCallsSaved: 1
    });
  });

  it("mode 'speculate_exec' refuses lasting, consequences, and unmarked mutation tools", async () => {
    for (const [tool, label] of [
      [LASTING_TOOL, "lasting"],
      [CONSEQUENTIAL_TOOL, "consequences"],
      [UNMARKED_MUTATE_TOOL, "unmarked"]
    ] as const) {
      const store = createMemoryPredictionStore();
      const policy = { minConfidence: 0.75, minObservations: 2, ewmaAlpha: 0.5 };
      for (let i = 0; i < 2; i += 1) {
        const warmer = createNextActionPredictionController({
          mode: "shadow",
          policy,
          store,
          environmentId: "kiosk",
          taskId: `task-refuse-${label}`,
          projectId: "proj-1"
        });
        const decide = vi
          .fn()
          .mockResolvedValueOnce({ kind: "tool_call", callId: "c1", toolId: tool.toolId, input: {}, usage: USAGE })
          .mockResolvedValueOnce({ kind: "complete", result: { done: true }, usage: USAGE });
        await runAutomationStudioLlmEvidenceLoop({
          tools: [tool],
          decide,
          executeTool: async () => ({ kind: "llm_evidence_tool_execution", evidence: { ok: true, changed: true }, effectApplied: true }),
          prediction: makeHook({ controller: warmer, snapshot: SNAPSHOT_BY_LEN, safetyByTool: SAFETY_MAP })
        });
        await warmer.flush();
      }
      const controller = createNextActionPredictionController({
        mode: "speculate_exec",
        policy,
        store,
        environmentId: "kiosk",
        taskId: `task-refuse-${label}`,
        projectId: "proj-1"
      });
      const decide = vi
        .fn()
        .mockResolvedValueOnce({ kind: "tool_call", callId: "c1", toolId: tool.toolId, input: {}, usage: USAGE })
        .mockResolvedValueOnce({ kind: "complete", result: { done: true }, usage: USAGE });
      await runAutomationStudioLlmEvidenceLoop({
        tools: [tool],
        decide,
        executeTool: async () => ({ kind: "llm_evidence_tool_execution", evidence: { ok: true, changed: true }, effectApplied: true }),
        prediction: makeHook({ controller, snapshot: SNAPSHOT_BY_LEN, safetyByTool: SAFETY_MAP })
      });
      await controller.flush();

      expect(decide, label).toHaveBeenCalledTimes(2);
      expect(controller.getSummary().speculativeExecuted, label).toBe(0);
    }
  });

  it("mode 'speculate_exec' falls back to LLM with decay and round cooldown on unexpected post-state or failure", async () => {
    const store = createMemoryPredictionStore();
    const policy = { minConfidence: 0.75, minObservations: 2, ewmaAlpha: 0.5, decayOnMiss: 0.5 };

    // Warm step_preview with expected post-state snapshot route_1 (since evidenceLen grows 0 -> 1)
    for (let i = 0; i < 2; i += 1) {
      const warmer = createNextActionPredictionController({
        mode: "shadow",
        policy,
        store,
        environmentId: "kiosk",
        taskId: "task-miss",
        projectId: "proj-1"
      });
      const decide = vi
        .fn()
        .mockResolvedValueOnce({ kind: "tool_call", callId: "c1", toolId: "step_preview", input: {}, usage: USAGE })
        .mockResolvedValueOnce({ kind: "complete", result: { done: true }, usage: USAGE });
      await runAutomationStudioLlmEvidenceLoop({
        tools: [SAFE_STEP_TOOL],
        decide,
        executeTool: async () => ({ kind: "llm_evidence_tool_execution", evidence: { ok: true, changed: true }, effectApplied: true }),
        prediction: makeHook({ controller: warmer, snapshot: SNAPSHOT_BY_LEN, safetyByTool: SAFETY_MAP })
      });
      await warmer.flush();
    }

    const beforeEntry = (await store.list("proj-1", "task-miss")).find((e) => e.matchTier === "settled")!;
    expect(beforeEntry.stats.ewmaConfidence).toBeGreaterThanOrEqual(0.75);

    const controller = createNextActionPredictionController({
      mode: "speculate_exec",
      policy,
      store,
      environmentId: "kiosk",
      taskId: "task-miss",
      projectId: "proj-1"
    });
    const decide = vi
      .fn()
      .mockResolvedValueOnce({ kind: "tool_call", callId: "llm.1", toolId: "step_alt", input: {}, usage: USAGE })
      .mockResolvedValueOnce({ kind: "complete", result: { done: true }, usage: USAGE });
    const executeTool = vi
      .fn()
      // Speculative call returns unexpected failure (`ok: false`)
      .mockResolvedValueOnce({ kind: "llm_evidence_tool_execution", evidence: { ok: false, code: "unexpected_screen" } as JsonObject, effectApplied: false })
      .mockResolvedValueOnce({ kind: "llm_evidence_tool_execution", evidence: { ok: true }, effectApplied: true });

    const result = await runAutomationStudioLlmEvidenceLoop({
      tools: [SAFE_STEP_TOOL, ALT_STEP_TOOL],
      decide,
      executeTool,
      prediction: makeHook({ controller, snapshot: SNAPSHOT_BY_LEN, safetyByTool: SAFETY_MAP })
    });
    await controller.flush();

    expect(result.ok).toBe(true);
    expect(decide).toHaveBeenCalledTimes(2);
    expect(controller.getSummary()).toMatchObject({
      speculativeExecuted: 1,
      speculativeSucceeded: 0,
      speculativeFallbacks: 1
    });
    const afterEntry = (await store.list("proj-1", "task-miss")).find((e) => e.key === beforeEntry.key)!;
    expect(afterEntry.stats.ewmaConfidence).toBeCloseTo(beforeEntry.stats.ewmaConfidence * 0.5, 6);
    expect(afterEntry.recentEdits.some((edit) => edit.reason === "miss_decay")).toBe(true);

    // Immediately verify cooldown blocks re-speculating into the same (state, intent) pair inside this controller
    const retryCandidate = await controller.trySpeculate(
      SNAPSHOT_BY_LEN(0),
      {},
      (action) => SAFETY_MAP[action.toolId],
      (template) => ({ ok: true, params: template.params, targetIdentityDigests: [] })
    );
    expect(retryCandidate).toBeNull();
  });

  it("downgrades speculate_exec to speculate_prep when isExploreMode is true and allowInExplore is false", async () => {
    const store = createMemoryPredictionStore();
    const policy = { minConfidence: 0.75, minObservations: 2, ewmaAlpha: 0.5, allowInExplore: false, prepMinConfidence: 0.4 };
    for (let i = 0; i < 2; i += 1) {
      const warmer = createNextActionPredictionController({
        mode: "shadow",
        policy,
        store,
        environmentId: "kiosk",
        taskId: "task-explore-guard",
        projectId: "proj-1"
      });
      const decide = vi
        .fn()
        .mockResolvedValueOnce({ kind: "tool_call", callId: "c1", toolId: "step_preview", input: {}, usage: USAGE })
        .mockResolvedValueOnce({ kind: "complete", result: { done: true }, usage: USAGE });
      await runAutomationStudioLlmEvidenceLoop({
        tools: [SAFE_STEP_TOOL],
        decide,
        executeTool: async () => ({ kind: "llm_evidence_tool_execution", evidence: { ok: true, changed: true }, effectApplied: true }),
        prediction: makeHook({ controller: warmer, snapshot: SNAPSHOT_BY_LEN, safetyByTool: SAFETY_MAP })
      });
      await warmer.flush();
    }

    const hints: EnvironmentPrepareHint[] = [];
    const controller = createNextActionPredictionController({
      mode: "speculate_exec",
      policy,
      store,
      environmentId: "kiosk",
      taskId: "task-explore-guard",
      projectId: "proj-1",
      isExploreMode: true,
      emitPrepareHint: (hint) => {
        hints.push(hint);
      }
    });
    expect(controller.effectiveMode).toBe("speculate_prep");
    const decide = vi
      .fn()
      .mockResolvedValueOnce({ kind: "tool_call", callId: "c1", toolId: "step_preview", input: {}, usage: USAGE })
      .mockResolvedValueOnce({ kind: "complete", result: { done: true }, usage: USAGE });
    await runAutomationStudioLlmEvidenceLoop({
      tools: [SAFE_STEP_TOOL],
      decide,
      executeTool: async () => ({ kind: "llm_evidence_tool_execution", evidence: { ok: true, changed: true }, effectApplied: true }),
      prediction: makeHook({ controller, snapshot: SNAPSHOT_BY_LEN, safetyByTool: SAFETY_MAP })
    });
    await controller.flush();

    expect(decide).toHaveBeenCalledTimes(2);
    expect(hints).toHaveLength(1);
    expect(controller.getSummary().speculativeExecuted).toBe(0);
  });
});
