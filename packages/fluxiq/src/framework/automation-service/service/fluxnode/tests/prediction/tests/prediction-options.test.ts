// Unit tests for `prediction` and `predictionPolicy` plumbing through `fluxNodeResolvedSettingsView`
// and `fluxNodeCallerOptions`.

import { resolveFluxNodeOptions } from "@fluxiq/contracts/fluxnode";
import { SETTINGS_REGISTRY, resolveSettings } from "@fluxiq/contracts/settings";
import { describe, expect, it } from "vitest";
import { fluxNodeCallerOptions } from "../../../caller-options.ts";
import { fluxNodeResolvedSettingsView } from "../../../overrides-frame.ts";

describe("prediction and predictionPolicy plumbing through overrides-frame and caller-options", () => {
  it("extracts default prediction mode and non-default predictionPolicy leaves from ResolvedSettings", () => {
    const defaultView = fluxNodeResolvedSettingsView(resolveSettings({ registry: SETTINGS_REGISTRY, layers: {} }));
    expect(defaultView.options.prediction).toBe("off");
    expect(defaultView.overrides.predictionPolicy).toEqual({});
    expect(defaultView.hasOverrides).toBe(false);

    const customResolved = resolveSettings({
      registry: SETTINGS_REGISTRY,
      layers: {
        server: { values: { "predictionPolicy.decayOnMiss": 0.4 } },
        workspace: { values: { "predictionPolicy.minObservations": 8 } },
        project: { values: { "predictionPolicy.prepMinConfidence": 0.5 } },
        client: { values: { "predictionPolicy.ewmaAlpha": 0.3 } },
        fluxnode: { values: { "predictionPolicy.minConfidence": 0.9 } },
        run: {
          values: {
            prediction: "speculate_exec",
            "predictionPolicy.maxEntries": 500,
            "predictionPolicy.ttlMs": 3_600_000,
            "predictionPolicy.allowInExplore": true
          }
        }
      }
    });
    const customView = fluxNodeResolvedSettingsView(customResolved);
    expect(customView.options.prediction).toBe("speculate_exec");
    expect(customView.overrides.predictionPolicy).toEqual({
      minConfidence: 0.9,
      minObservations: 8,
      ewmaAlpha: 0.3,
      decayOnMiss: 0.4,
      prepMinConfidence: 0.5,
      maxEntries: 500,
      ttlMs: 3_600_000,
      allowInExplore: true
    });
    expect(customView.hasOverrides).toBe(true);
  });

  it("omits prediction when off and threads non-off prediction + non-empty predictionPolicy into caller options", () => {
    const baseInput = {
      spec: { name: "library.lookup", scope: { acts: [] as [] }, hasCheck: false },
      specHash: "a".repeat(64),
      runId: "fnr-pred-1",
      inputs: {},
      bridge: undefined,
      personAsk: { raised: () => undefined }
    };

    const offOptions = fluxNodeCallerOptions({
      ...baseInput,
      options: resolveFluxNodeOptions(undefined, undefined),
      predictionPolicy: {}
    });
    expect("prediction" in offOptions).toBe(false);
    expect("predictionPolicy" in offOptions).toBe(false);

    const activeOptions = fluxNodeCallerOptions({
      ...baseInput,
      options: resolveFluxNodeOptions({ prediction: "speculate_prep" }, undefined),
      predictionPolicy: { prepMinConfidence: 0.55, allowInExplore: true }
    });
    expect(activeOptions.prediction).toBe("speculate_prep");
    expect(activeOptions.predictionPolicy).toEqual({ prepMinConfidence: 0.55, allowInExplore: true });
  });
});
