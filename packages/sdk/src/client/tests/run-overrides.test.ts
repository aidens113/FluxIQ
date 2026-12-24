import { flattenSettingsValues, nestSettingsValues, SETTINGS_ACCESS_REGISTRY, SETTINGS_BEHAVIOUR_REGISTRY } from "@fluxiq/contracts/settings";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { defineFluxNode } from "../../define/index.ts";
import { SdkError } from "../../errors/index.ts";
import { pipeline } from "../../pipeline/index.ts";
import { FLUXNODE_PROMPT_SECTIONS, type FluxNodePromptSectionId } from "../../index.ts";
import { buildPipelineRunRequest } from "../build-pipeline-run-request.ts";
import { buildResumeRequest, buildRunRequest } from "../build-run-request.ts";
import type { ResumeOptions } from "../resume-options.ts";
import type { RunOptions } from "../run-types.ts";
import { splitRunOverrides } from "../split-run-overrides.ts";
import { startRunBody } from "../start-run-body.ts";

/** What a JS caller can pass to resume though the type does not offer it. */
const jsResume = (overrides: Record<string, unknown>): ResumeOptions => ({ overrides }) as unknown as ResumeOptions;

const node = defineFluxNode({ name: "demo.read-title", runtime: "web", goal: "Read the title.", start: "https://example.test/", outputs: z.object({ title: z.string() }), scope: { sites: ["example.test"], acts: ["read"] } });

describe("run overrides", () => {
  it("still sends an options-only overrides as request.options", () => {
    const request = buildRunRequest(node, {}, { overrides: { retries: 5 } });
    expect(request.options).toEqual({ retries: 5 });
    expect(request).not.toHaveProperty("overrides");
  });

  it("splits one flat overrides object into request.options and request.overrides", () => {
    const section: FluxNodePromptSectionId = "explorer.role.task";
    const request = buildRunRequest(node, {}, { overrides: { retries: 6, budgetUsd: 1, prompts: { [section]: { mode: "append", text: "Prefer the header." } }, judgeCriteria: ["Title is not empty."], pace: { minStepGapMs: 500 } } });
    expect(request.options).toEqual({ retries: 6, budgetUsd: 1 });
    expect(request.overrides).toEqual({ prompts: { "explorer.role.task": { mode: "append", text: "Prefer the header." } }, judgeCriteria: ["Title is not empty."], pace: { minStepGapMs: 500 } });
  });

  it("sends overrides-only keys without an options field", () => {
    const request = buildRunRequest(node, {}, { overrides: { models: { judge: "claude-haiku-5-5" } } });
    expect(request).not.toHaveProperty("options");
    expect(request.overrides).toEqual({ models: { judge: "claude-haiku-5-5" } });
  });

  it("leaves an unknown key in overrides, for the engine to refuse by name", () => {
    const request = buildRunRequest(node, {}, { overrides: { mystery: 1 } as unknown as NonNullable<RunOptions["overrides"]> });
    expect(request.overrides).toEqual({ mystery: 1 });
  });

  it("passes options on a pipeline run, and refuses overrides there by the contract's code", () => {
    const built = pipeline("demo.pass").fromInput("rows").transform({ fn: (records) => records }).build();
    const request = buildPipelineRunRequest(built, {}, { overrides: { retries: 4 } });
    expect(request.options).toEqual({ retries: 4 });
    expect(request.overrides).toBeUndefined();
    expect(() => buildPipelineRunRequest(built, {}, { overrides: { retries: 4, judgeCriteria: ["Rows are not empty."] } })).toThrowError(expect.objectContaining({ code: "run_request.overrides_on_pipeline" }));
  });

  it("exports the section ids", () => {
    expect(FLUXNODE_PROMPT_SECTIONS["explorer.role.task"]?.policy).toBe("open");
  });
});

describe("resume", () => {
  it("builds a bare resume request", () => {
    expect(buildResumeRequest("handle-0000000001", {})).toEqual({ resumeHandle: "handle-0000000001" });
  });

  it("passes a resume's secret inputs given again, beside the budget it adds", () => {
    expect(buildResumeRequest("handle-0000000001", { secretInputs: { code: "card-code-5521" }, addBudgetUsd: 1 })).toEqual({ resumeHandle: "handle-0000000001", addBudgetUsd: 1, secretInputs: { code: "card-code-5521" } });
  });

  it("refuses options a JS caller passed, by the contract's code, before building a request", () => {
    const attempt = () => buildResumeRequest("handle-0000000001", jsResume({ retries: 5 }));
    expect(attempt).toThrow(SdkError);
    expect(attempt).toThrowError(expect.objectContaining({ code: "run_request.options_on_resume" }));
  });

  it("refuses overrides a JS caller passed", () => {
    expect(() => buildResumeRequest("handle-0000000001", jsResume({ judgeCriteria: ["x"] }))).toThrowError(expect.objectContaining({ code: "run_request.overrides_on_resume" }));
  });
});

const SAMPLE_BEHAVIOUR_VALUES: Readonly<Record<string, unknown>> = {
  retries: 5,
  judge: "always",
  budgetUsd: 0.75,
  budgetCeilingUsd: 0.5,
  model: "claude-haiku-5-5",
  mode: "explore",
  timeoutMs: 45_000,
  humanness: 30,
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

const neutralNode = defineFluxNode({
  name: "records.read-summary",
  runtime: "records",
  goal: "Read the summary.",
  start: "records://inbox",
  outputs: z.object({ summary: z.string() }),
  scope: { acts: [] }
});

describe("settings registry carriers and layer refusals", () => {
  it("routes every run-settable behaviour key to its registry carrier and passes startRunBody", () => {
    const runEntries = SETTINGS_BEHAVIOUR_REGISTRY.filter((entry) => entry.layers.includes("run"));
    expect(runEntries.length).toBeGreaterThan(20);
    for (const entry of runEntries) {
      expect(SAMPLE_BEHAVIOUR_VALUES).toHaveProperty([entry.key]);
      const sample = SAMPLE_BEHAVIOUR_VALUES[entry.key];
      const input = nestSettingsValues({ [entry.key]: sample });
      const request = buildRunRequest(neutralNode, {}, { overrides: input as NonNullable<RunOptions["overrides"]> });
      const body = startRunBody(request, undefined);
      if (entry.carrier === "options") {
        expect(flattenSettingsValues(SETTINGS_BEHAVIOUR_REGISTRY, (body.options ?? {}) as Record<string, unknown>).values).toEqual({ [entry.key]: sample });
        expect(body.overrides).toBeUndefined();
      } else if (entry.carrier === "overrides") {
        expect(flattenSettingsValues(SETTINGS_BEHAVIOUR_REGISTRY, (body.overrides ?? {}) as Record<string, unknown>).values).toEqual({ [entry.key]: sample });
        expect(body.options).toBeUndefined();
      } else {
        throw new Error(`Unexpected run-layer carrier for ${entry.key}: ${entry.carrier}`);
      }
    }
  });

  it("carries every client-settable behaviour key in context.clientSettings and merges nested groups key by key", () => {
    const clientEntries = SETTINGS_BEHAVIOUR_REGISTRY.filter((entry) => entry.layers.includes("client"));
    const flat: Record<string, unknown> = {};
    for (const entry of clientEntries) flat[entry.key] = SAMPLE_BEHAVIOUR_VALUES[entry.key];
    const nested = nestSettingsValues(flat);
    const body = startRunBody({ spec: neutralNode.spec, inputs: {} }, nested);
    expect(body.context?.clientSettings).toEqual(nested);

    const merged = startRunBody(
      {
        spec: neutralNode.spec,
        inputs: {},
        context: {
          clientSettings: {
            deadlines: { llmCallMs: 15_000 },
            prompts: { "explorer.role.task": { mode: "append", text: "Run-specific." } }
          }
        }
      },
      {
        deadlines: { llmCallMs: 30_000, judgeMs: 45_000 },
        prompts: { "explorer.role.rows": { mode: "append", text: "Connection-wide." } }
      }
    );
    expect(merged.context?.clientSettings).toEqual({
      deadlines: { llmCallMs: 15_000, judgeMs: 45_000 },
      prompts: {
        "explorer.role.rows": { mode: "append", text: "Connection-wide." },
        "explorer.role.task": { mode: "append", text: "Run-specific." }
      }
    });
  });

  it("refuses every access-only key at run time, naming the key, layer, and who can set it", () => {
    for (const entry of SETTINGS_ACCESS_REGISTRY) {
      const input = nestSettingsValues({ [entry.key]: entry.default ?? "always" });
      let caught: unknown;
      try {
        splitRunOverrides(input);
      } catch (error: unknown) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(SdkError);
      const sdkError = caught as SdkError;
      expect(sdkError.code).toBe("invalid_inputs");
      expect(sdkError.message).toContain(entry.key);
      expect(sdkError.message.toLowerCase()).toContain("run");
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

  it("refuses non-run behaviour keys in RunOptions.overrides and access keys in direct startRunBody calls", () => {
    const asRunOverrides = (raw: Record<string, unknown>): NonNullable<RunOptions["overrides"]> => raw as unknown as NonNullable<RunOptions["overrides"]>;
    const asStartRequest = (raw: Record<string, unknown>): Parameters<typeof startRunBody>[0] => raw as unknown as Parameters<typeof startRunBody>[0];
    expect(() => buildRunRequest(neutralNode, {}, { overrides: asRunOverrides({ assistant: { allowanceUsd: 2 } }) })).toThrow(/assistant\.allowanceUsd.*a run.*server's settings file or the panel/u);
    expect(() => buildRunRequest(neutralNode, {}, { overrides: asRunOverrides({ startingHumanness: 25 }) })).toThrow(/startingHumanness.*a run.*client/u);
    expect(() => startRunBody(asStartRequest({ spec: neutralNode.spec, inputs: {}, options: { permissions: { askAtStart: "always" } } }), undefined)).toThrow(/permissions\.askAtStart.*access setting.*server's settings file or the panel/u);
    expect(() => startRunBody(asStartRequest({ spec: neutralNode.spec, inputs: {}, context: { clientSettings: { permissions: { askAtStart: "always" } } } }), undefined)).toThrow(/permissions\.askAtStart.*access setting.*server's settings file or the panel/u);
  });
});
