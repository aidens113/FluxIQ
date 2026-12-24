import type { FluxNodeOptions } from "@fluxiq/contracts/fluxnode";
import { nestSettingsValues, SETTINGS_BEHAVIOUR_REGISTRY } from "@fluxiq/contracts/settings";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { SdkError } from "../../errors/index.ts";
import { defineFluxNode } from "../define-fluxnode.ts";
import { isFluxNode } from "../is-fluxnode.ts";

const inputs = z.object({ query: z.string(), country: z.string(), count: z.number().int().max(10) });
const outputs = z.object({ listings: z.array(z.object({ title: z.string(), price: z.number(), url: z.string().url() })) });

function cheapestListings() {
  return defineFluxNode({
    name: "market.cheapest-listings",
    runtime: "web",
    goal: "Find the {count} cheapest listings for {query} that ship to {country}.",
    start: "https://market.example/",
    inputs,
    outputs,
    scope: { sites: ["market.example"], acts: ["read"] },
    check: ({ outputs: found, inputs: given }) => found.listings.length === given.count || "wrong number of listings",
    options: { retries: 3, judge: "auto", budgetUsd: 0.5, model: "claude-haiku-5-5" }
  });
}

describe("defineFluxNode", () => {
  it("builds the plan's sample into a spec the contracts accept", () => {
    const node = cheapestListings();
    expect(isFluxNode(node)).toBe(true);
    expect(node.spec.hasCheck).toBe(true);
    expect(node.spec.inputs?.properties?.count).toEqual({ type: "integer", maximum: 10 });
    expect(node.spec.scope).toEqual({ sites: ["market.example"], acts: [] });
  });

  it("keeps the check in this process, typed from the zod schemas", async () => {
    const node = cheapestListings();
    const verdict = await node.check?.({ outputs: { listings: [] }, inputs: { query: "x", country: "UK", count: 1 } });
    expect(verdict).toBe("wrong number of listings");
  });

  it("hashes the spec once, the same for the same declaration", async () => {
    const first = cheapestListings();
    expect(await first.hash()).toMatch(/^[0-9a-f]{64}$/u);
    expect(await first.hash()).toBe(await cheapestListings().hash());
  });

  it("says where the declaration is wrong", () => {
    const attempt = (): unknown => defineFluxNode({ name: "Bad Name", runtime: "web", goal: "Do {thing}.", start: "https://market.example/", scope: { sites: ["market.example"], acts: [] } });
    expect(attempt).toThrow(SdkError);
    expect(attempt).toThrow(/FluxNode "Bad Name" is not valid/u);
  });

  it("refuses a bare pattern in a zod type, suggesting a format", () => {
    expect(() => defineFluxNode({ name: "a.b", runtime: "web", goal: "x", start: "https://market.example/", outputs: z.object({ sku: z.string().regex(/^[A-Z]+$/u) }), scope: { acts: [] } })).toThrow(/bare "pattern".*format/su);
  });

  it("accepts raw JSON Schema and maps uses to names", () => {
    const helper = defineFluxNode({ name: "market.helper", runtime: "web", goal: "Help.", start: "https://market.example/", scope: { acts: [] } });
    const node = defineFluxNode({ name: "market.main", runtime: "web", goal: "Main.", start: "https://market.example/", outputs: { type: "object", properties: { n: { type: "integer" } }, required: ["n"] }, scope: { acts: [] }, uses: [helper, "market.other"] });
    expect(node.spec.uses).toEqual(["market.helper", "market.other"]);
    expect(node.spec.hasCheck).toBe(false);
  });
});

describe("defineFluxNode overrides", () => {
  it("puts typed overrides on the spec and refuses a locked section", () => {
    const base = { name: "demo.with-overrides", runtime: "web" as const, goal: "Read the title.", start: "https://example.test/", scope: { sites: ["example.test"], acts: ["read" as const] } };
    const node = defineFluxNode({ ...base, overrides: { prompts: { "explorer.role.task": { mode: "append", text: "Prefer the header." } }, judgeCriteria: ["Not empty."] } });
    expect(node.spec.overrides).toEqual({ prompts: { "explorer.role.task": { mode: "append", text: "Prefer the header." } }, judgeCriteria: ["Not empty."] });
    expect(() => defineFluxNode({ ...base, overrides: { prompts: { "core.output_rules": { mode: "replace", text: "x" } } } })).toThrow(SdkError);
  });

  it("accepts every FluxNode-settable behaviour setting in options and overrides and refuses access keys", () => {
    const sample: Readonly<Record<string, unknown>> = {
      retries: 5,
      judge: "always",
      budgetUsd: 0.75,
      budgetCeilingUsd: 0.5,
      model: "claude-haiku-5-5",
      mode: "explore",
      timeoutMs: 45_000,
      humanness: 30,
      recordings: false,
      offlineEngine: true,
      prediction: "shadow",
      reasoner: "symbolic",
      teacherOnGap: "off",
      prompts: { "explorer.role.task": { mode: "append", text: "Prefer concise rows." } },
      judgeCriteria: ["Not empty."],
      tools: { "core.run_flow": { mode: "append", text: "Keep steps narrow." } },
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
    const flatOptions: Record<string, unknown> = {};
    const flatOverrides: Record<string, unknown> = {};
    for (const entry of SETTINGS_BEHAVIOUR_REGISTRY.filter((item) => item.layers.includes("fluxnode"))) {
      expect(sample).toHaveProperty([entry.key]);
      if (entry.carrier === "options") flatOptions[entry.key] = sample[entry.key];
      else if (entry.carrier === "overrides") flatOverrides[entry.key] = sample[entry.key];
    }
    const expectedOptions = nestSettingsValues(flatOptions);
    const expectedOverrides = nestSettingsValues(flatOverrides);
    const node = defineFluxNode({
      name: "records.all-settings",
      runtime: "records",
      goal: "Read all records.",
      start: "records://inbox",
      scope: { acts: [] },
      options: expectedOptions,
      overrides: expectedOverrides
    });
    expect(node.spec.options).toEqual(expectedOptions);
    expect(node.spec.overrides).toEqual(expectedOverrides);
    expect(() =>
      defineFluxNode({
        name: "records.bad-access",
        runtime: "records",
        goal: "Read all records.",
        start: "records://inbox",
        scope: { acts: [] },
        options: { permissions: { askAtStart: "always" } } as unknown as FluxNodeOptions
      })
    ).toThrow(SdkError);
  });
});
