// What a FluxNode run hands its attempt to keep for a person's press (W3, t899): the overrides frame it set, and
// never a secret input, which travels beside the run (`runtime/run-secrets/`) and so is not among the kept options.
import { fluxNodeSpecSchema, resolveFluxNodeOptions, type FluxNodeSpec } from "@fluxiq/contracts/fluxnode";
import { SETTINGS_REGISTRY, resolveSettings } from "@fluxiq/contracts/settings";
import { describe, expect, it } from "vitest";
import { automationStudioAnswerFirstCallerOptionsRead, automationStudioAnswerFirstKeptCallerOptions } from "../../answer-first/caller/index.ts";
import { fluxNodeCallerOptions } from "../caller-options.ts";
import { fluxNodeResolvedSettingsView, fluxNodeRunOverridesFrame } from "../overrides-frame.ts";

const spec: FluxNodeSpec = fluxNodeSpecSchema.parse({ name: "library.sign-in", runtime: "library", start: "library://account", goal: "Sign in with {password}.", inputs: { type: "object", properties: { card: { type: "string" }, password: { type: "string", format: "secret" } }, required: ["card", "password"] }, scope: { acts: [] } });
const resolved = { prompts: { "core.efficiency": { mode: "append" as const, text: "Prefer fewer steps." } }, judgeCriteria: [], tools: {}, models: {}, deadlines: { actionTimeoutMs: 45_000 }, retryWaits: {}, pace: { minStepGapMs: 5 }, predictionPolicy: {}, repeatPolicy: { mode: "relaxed" as const, exactRepeatLimit: 4 } };

describe("the options a FluxNode run hands its attempt", () => {
  it("carry the run's frame, which is what a press on the attempt sets, and no secret input", () => {
    const frame = fluxNodeRunOverridesFrame(resolved, 6, "d".repeat(64));
    const options = fluxNodeCallerOptions({
      spec, specHash: "a".repeat(64), runId: "fnr-1", inputs: { card: "c-1" }, bridge: undefined, personAsk: { raised: () => undefined },
      options: { ...resolveFluxNodeOptions(spec.options, undefined), retries: 6 }, runOverrides: frame, repeatPolicy: resolved.repeatPolicy
    });
    expect(options.runOverrides).toEqual({ nodeAttempts: 7, deadlines: { actionTimeoutMs: 45_000 }, prompts: resolved.prompts, pace: { minStepGapMs: 5 }, digest: "d".repeat(64) });
    expect(options.repeatPolicy).toEqual({ mode: "relaxed", exactRepeatLimit: 4 });
    const kept = JSON.parse(JSON.stringify(automationStudioAnswerFirstKeptCallerOptions(options))) as Record<string, unknown>;
    expect(automationStudioAnswerFirstCallerOptionsRead(kept).runOverrides).toEqual(frame);
    expect(automationStudioAnswerFirstCallerOptionsRead(kept).repeatPolicy).toEqual({ mode: "relaxed", exactRepeatLimit: 4 });
    // The secret was never in the options, so nothing a press reads can hold it.
    expect(JSON.stringify(kept)).not.toContain("hunter2");
    expect(options.inputs).toEqual({ card: "c-1" });
  });

  it("carry no frame where the run set none", () => {
    const options = fluxNodeCallerOptions({ spec, specHash: "a".repeat(64), runId: "fnr-1", inputs: {}, bridge: undefined, personAsk: { raised: () => undefined }, options: resolveFluxNodeOptions(spec.options, undefined) });
    expect("runOverrides" in options).toBe(false);
  });

  it("extracts all 9 repeatPolicy leaves and deadlines.actionTimeoutMs across 7 settings layers and omits untouched defaults from callerOptions", () => {
    const defaultResolved = resolveSettings({ registry: SETTINGS_REGISTRY, layers: {} });
    const defaultView = fluxNodeResolvedSettingsView(defaultResolved);
    expect(defaultView.overrides.repeatPolicy).toEqual({});
    expect(defaultView.overrides.deadlines).toEqual({});
    const defaultCaller = fluxNodeCallerOptions({
      spec, specHash: "a".repeat(64), runId: "fnr-default", inputs: {}, bridge: undefined,
      personAsk: { raised: () => undefined }, options: defaultView.options, repeatPolicy: defaultView.overrides.repeatPolicy
    });
    expect("repeatPolicy" in defaultCaller).toBe(false);

    const layered = resolveSettings({
      registry: SETTINGS_REGISTRY,
      layers: {
        server: { values: { "repeatPolicy.mode": "relaxed", "repeatPolicy.exactRepeatLimit": 2, "deadlines.actionTimeoutMs": 20_000 } },
        workspace: { values: { "repeatPolicy.nearRepeatAt": 5 } },
        project: { values: { "repeatPolicy.sameSuccessAt": 7, "deadlines.actionTimeoutMs": 25_000 } },
        client: { values: { "repeatPolicy.sameActAt": 4, "repeatPolicy.singleCycleAt": 5 } },
        fluxnode: { values: { "repeatPolicy.noProgressWindow": 20, "repeatPolicy.refusalsBeforeChange": 5, "deadlines.actionTimeoutMs": 40_000 } },
        run: { values: { "repeatPolicy.exactRepeatLimit": 4, "repeatPolicy.allowSameViewActionRepeat": true, "deadlines.actionTimeoutMs": 55_000 } }
      }
    });
    const view = fluxNodeResolvedSettingsView(layered);
    expect(view.hasOverrides).toBe(true);
    expect(view.overrides.repeatPolicy).toEqual({
      mode: "relaxed",
      exactRepeatLimit: 4,
      nearRepeatAt: 5,
      sameSuccessAt: 7,
      sameActAt: 4,
      singleCycleAt: 5,
      noProgressWindow: 20,
      refusalsBeforeChange: 5,
      allowSameViewActionRepeat: true
    });
    expect(view.overrides.deadlines).toEqual({ actionTimeoutMs: 55_000 });
    const frame = fluxNodeRunOverridesFrame(view.overrides, view.options.retries, undefined);
    expect(frame.deadlines).toEqual({ actionTimeoutMs: 55_000 });
  });
});
