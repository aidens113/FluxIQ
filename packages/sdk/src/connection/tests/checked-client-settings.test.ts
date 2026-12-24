// Client settings at connect time (settings plan, E6): every client-settable behaviour setting
// passes in the registry's nested shape; every access-only or higher-layer-only key is refused
// before any request, naming the key, the client layer, and who can set it.
import type { FluxIQClientSettings } from "@fluxiq/contracts/connection";
import { nestSettingsValues, SETTINGS_ACCESS_REGISTRY, SETTINGS_BEHAVIOUR_REGISTRY } from "@fluxiq/contracts/settings";
import { describe, expect, it } from "vitest";
import { SdkError } from "../../errors/index.ts";
import { checkedClientSettings } from "../checked-client-settings.ts";
import { linkToServer } from "../link-to-server.ts";

const SAMPLE_BY_KEY: Readonly<Record<string, unknown>> = {
  retries: 5,
  judge: "always",
  budgetUsd: 0.75,
  budgetCeilingUsd: 0.5,
  model: "claude-haiku-5-5",
  mode: "explore",
  timeoutMs: 45_000,
  humanness: 35,
  startingHumanness: 20,
  recordings: false,
  offlineEngine: true,
  prediction: "shadow",
  reasoner: "symbolic",
  teacherOnGap: "off",
  prompts: { "explorer.role.task": { mode: "append", text: "Keep answers short." } },
  judgeCriteria: ["Output includes every required field."],
  tools: { "core.run_flow": { mode: "append", text: "Prefer concise steps." } },
  "models.explore": "claude-haiku-5-5",
  "models.judge": "claude-haiku-5-5",
  "models.repair": "claude-haiku-5-5",
  "deadlines.llmCallMs": 25_000,
  "deadlines.actionTimeoutMs": 30_000,
  "deadlines.judgeMs": 45_000,
  "deadlines.personWaitMs": 90_000,
  "deadlines.modelSilence.baseMs": 4_000,
  "deadlines.modelSilence.capMs": 30_000,
  "retryWaits.backoffMs": [200, 800],
  "retryWaits.perNodeMs": 40_000,
  "retryWaits.perRunMs": 180_000,
  "pace.minStepGapMs": 250,
  "predictionPolicy.minConfidence": 0.9,
  "predictionPolicy.minObservations": 4,
  "predictionPolicy.ewmaAlpha": 0.25,
  "predictionPolicy.decayOnMiss": 0.5,
  "predictionPolicy.prepMinConfidence": 0.4,
  "predictionPolicy.maxEntries": 500,
  "predictionPolicy.ttlMs": 3_600_000,
  "predictionPolicy.allowInExplore": false,
  "repeatPolicy.mode": "strict",
  "repeatPolicy.exactRepeatLimit": 1,
  "repeatPolicy.nearRepeatAt": 2,
  "repeatPolicy.sameSuccessAt": 3,
  "repeatPolicy.sameActAt": 2,
  "repeatPolicy.singleCycleAt": 3,
  "repeatPolicy.noProgressWindow": 12,
  "repeatPolicy.refusalsBeforeChange": 3,
  "repeatPolicy.allowSameViewActionRepeat": false
};

describe("checkedClientSettings and linkToServer", () => {
  it("accepts every client-settable behaviour setting in the registry's nested shape", () => {
    const clientEntries = SETTINGS_BEHAVIOUR_REGISTRY.filter((entry) => entry.layers.includes("client"));
    expect(clientEntries.length).toBeGreaterThan(20);
    const flat: Record<string, unknown> = {};
    for (const entry of clientEntries) {
      expect(SAMPLE_BY_KEY).toHaveProperty([entry.key]);
      flat[entry.key] = SAMPLE_BY_KEY[entry.key];
    }
    const nested = nestSettingsValues(flat);
    expect(checkedClientSettings(nested)).toEqual(nested);
    const link = linkToServer({ settings: nested });
    expect(link.settings).toEqual(nested);
  });

  it("refuses every access-only key at connect time, naming the key, layer, and who can set it", () => {
    for (const entry of SETTINGS_ACCESS_REGISTRY) {
      const candidate = nestSettingsValues({ [entry.key]: entry.default ?? "always" });
      let caught: unknown;
      try {
        linkToServer({ settings: candidate });
      } catch (error: unknown) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(SdkError);
      const sdkError = caught as SdkError;
      expect(sdkError.code).toBe("connection");
      expect(sdkError.message).toContain(entry.key);
      expect(sdkError.message.toLowerCase()).toContain("client");
      if (entry.record === undefined) {
        expect(sdkError.message).toMatch(/access setting/u);
        expect(sdkError.message).toMatch(/server's settings file|panel/u);
        expect(sdkError.issues[0]?.code).toBe("settings.not_at_layer");
      } else {
        expect(sdkError.message).toContain(entry.record);
        expect(sdkError.issues[0]?.code).toBe("settings.record");
      }
    }
  });

  it("refuses workspace-only behaviour settings at connect time, naming key, layer, and who can set them", () => {
    let caught: unknown;
    try {
      linkToServer({ settings: { assistant: { allowanceUsd: 1 } } as unknown as FluxIQClientSettings });
    } catch (error: unknown) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(SdkError);
    const sdkError = caught as SdkError;
    expect(sdkError.code).toBe("connection");
    expect(sdkError.message).toContain("assistant.allowanceUsd");
    expect(sdkError.message).toMatch(/a client/u);
    expect(sdkError.message).toMatch(/server's settings file or the panel/u);
  });
});
