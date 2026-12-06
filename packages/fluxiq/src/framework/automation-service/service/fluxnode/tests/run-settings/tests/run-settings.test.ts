// Settings resolution, run-settings frame, provenance, and offline derivation in FluxNode runs (settings plan E4):
// resolves once through `resolveSettingsForRun` across all seven layers, records full provenance (without raw
// prompt/tool/criteria text) on run and result, derives `offline.settings` with unchanged shape, reads
// `context.humanness ?? clientSettings.startingHumanness`, carries `fluxNodeRunId` onto caller options, and
// supports `addBudgetUsd` resume from lower layers.
import { createHash } from "node:crypto";
import {
  canonicalJson,
  fluxNodeRunSettingsSchema,
  fluxNodeSpecSchema,
  parseFluxNodeRunRequest,
  parseFluxNodeRunResult,
  type FluxNodeRunResult,
  type FluxNodeSpec
} from "@fluxiq/contracts/fluxnode";
import { describe, expect, it } from "vitest";
import { automationStudioRunSettings, automationStudioSetting } from "../../../../../../../runtime/run-settings/index.ts";
import { SettingsBinding, SettingsPanelStore } from "../../../../../../settings/index.ts";
import type { AutomationStudioService } from "../../../../../service.ts";
import { FluxNodeRun } from "../../../fluxnode-run.ts";
import type { FluxNodeRegisteredSpec } from "../../../owner-flows.ts";
import { fluxNodeCallerSettingsLayers, fluxNodeRunSettingsProvenance } from "../../../overrides-frame.ts";
import { createMemoryFluxNodeRunStore } from "../../../run-store/index.ts";
import { FluxNodeRunRegistry } from "../../../run-registry.ts";
import { runFluxNode, type FluxNodeRunContext } from "../../../run-fluxnode.ts";
import { fluxNodeTargetOf } from "../../../target-of.ts";
import type { FluxNodeHomes } from "../../../homes/index.ts";

const specOf = (over: Record<string, unknown> = {}): FluxNodeSpec =>
  fluxNodeSpecSchema.parse({
    name: "library.find-loans",
    runtime: "library",
    start: "library://account",
    goal: "List my loans whose title has {title} in it.",
    inputs: { type: "object", properties: { title: { type: "string" } }, required: ["title"] },
    scope: { acts: [] },
    ...over
  });

function fakeRunContext(
  service: object,
  seen: {
    settingsFrame?: ReturnType<typeof automationStudioRunSettings>;
    callerOptions?: Record<string, unknown>;
    attemptRequest?: Record<string, unknown>;
    insideSetting?: unknown;
  }[] = [],
  pauseMs = 0
): FluxNodeRunContext {
  const fakeService = Object.assign(service, {
    buildCancellation: { cancel: () => true },
    generateFlowBootstrapAdaptation: async (request: Record<string, unknown>, options: Record<string, unknown>) => {
      if (pauseMs) await new Promise((resolve) => setTimeout(resolve, pauseMs));
      seen.push({
        settingsFrame: automationStudioRunSettings(),
        callerOptions: options,
        attemptRequest: request,
        insideSetting: automationStudioSetting("deadlines.llmCallMs")
      });
      return { status: "stopped" };
    }
  });
  return {
    service: fakeService as unknown as AutomationStudioService,
    flows: { instruct: async () => undefined },
    modelCaller: { actorUserId: "t", actorSessionId: "t" },
    startLocationOf: () => undefined,
    personWaitMs: 600_000,
    now: () => 1_000
  };
}

describe("FluxNode 7-layer settings resolution and provenance", () => {
  it("resolves all 7 layers once, feeds run-settings frame and callerOptions, records provenance, and derives offline.settings", async () => {
    const service = {};
    const panel = new SettingsPanelStore();
    SettingsBinding.bind(service, {
      server: {
        values: { budgetUsd: 1.5, "deadlines.llmCallMs": 30_000, recordings: false },
        from: "fluxiq.settings.json"
      },
      panel
    });
    await panel.setWorkspace({ judge: "off", "retryWaits.perNodeMs": 12_000 });
    await panel.setProject("project.home", { timeoutMs: 90_000, "models.repair": "model.project" });
    await panel.setScoped("flow", "flow.1", { humanness: 55 });
    await panel.setScoped("person", "user.ana", { startingHumanness: 20 });

    const spec = specOf({
      options: { model: "model.fluxnode" },
      overrides: {
        prompts: { "explorer.role.task": { mode: "append", text: "Secret prompt prose from spec" } },
        tools: { "core.complete": { mode: "append", text: "Tool guidance prose" } },
        judgeCriteria: ["Criteria text kept out of provenance"]
      }
    });
    const registered: FluxNodeRegisteredSpec = {
      name: spec.name,
      specHash: "a".repeat(64),
      spec,
      projectId: "project.home",
      flowId: "flow.1",
      flowPath: "nodes/library/find-loans",
      registeredAt: 1
    };
    const target = { name: spec.name, specHash: registered.specHash, projectId: "project.home", flowId: "flow.1", flowPath: registered.flowPath };
    const run = new FluxNodeRun(
      "fnr-7layers",
      target,
      {
        inputs: { title: "Atlas" },
        options: { mode: "explore", offlineEngine: false },
        context: {
          home: { projectId: "project.home" },
          humanness: 35,
          clientSettings: { startingHumanness: 10, pace: { minStepGapMs: 250 } }
        }
      },
      "/events",
      () => 1_000,
      [],
      { owner: { principal: "person", actorUserId: "user.ana" } }
    );

    const seen: Parameters<typeof fakeRunContext>[1] = [];
    const outcome = await runFluxNode(fakeRunContext(service, seen), run, registered, "resume.fnr-7layers");
    const result = outcome.result;
    expect(parseFluxNodeRunResult(result).ok).toBe(true);
    expect(fluxNodeRunSettingsSchema.safeParse(result.settings).success).toBe(true);

    // Run-settings frame saw the resolved settings during the attempt and cleared outside.
    expect(seen).toHaveLength(1);
    expect(seen[0]?.insideSetting).toBe(30_000);
    expect(seen[0]?.settingsFrame?.["budgetUsd"]).toEqual({ value: 1.5, setBy: "server", from: "fluxiq.settings.json" });
    expect(automationStudioRunSettings()).toBeUndefined();

    // Caller options fed from resolved settings across all layers + fluxNodeRunId linkage.
    expect(seen[0]?.callerOptions).toMatchObject({
      fluxNodeRunId: "fnr-7layers",
      budgetUsd: 1.5,
      judge: "off",
      model: "model.fluxnode",
      humanness: 55
    });
    // Attempt request received client humanness as context.humanness ?? clientSettings.startingHumanness.
    expect(seen[0]?.attemptRequest?.humanness).toBe(35);

    // Every one of the 7 layers reports its exact setBy on result.settings and run.settings.
    expect(result.settings).toEqual(run.settings);
    expect(result.settings?.["deadlines.judgeMs"]).toMatchObject({ setBy: "default" });
    expect(result.settings?.["budgetUsd"]).toEqual({ value: 1.5, setBy: "server", from: "fluxiq.settings.json" });
    expect(result.settings?.["recordings"]).toEqual({ value: false, setBy: "server", from: "fluxiq.settings.json" });
    expect(result.settings?.["judge"]).toEqual({ value: "off", setBy: "workspace" });
    expect(result.settings?.["retryWaits.perNodeMs"]).toEqual({ value: 12_000, setBy: "workspace" });
    expect(result.settings?.["timeoutMs"]).toEqual({ value: 90_000, setBy: "project" });
    expect(result.settings?.["humanness"]).toEqual({ value: 55, setBy: "project", from: "flow:flow.1" });
    expect(result.settings?.["pace.minStepGapMs"]).toEqual({ value: 250, setBy: "client" });
    expect(result.settings?.["startingHumanness"]).toEqual({ value: 35, setBy: "client" });
    expect(result.settings?.["model"]).toEqual({ value: "model.fluxnode", setBy: "fluxnode" });
    expect(result.settings?.["mode"]).toEqual({ value: "explore", setBy: "run" });
    expect(result.settings?.["offlineEngine"]).toEqual({ value: false, setBy: "run" });

    // Prompts, tools, and judgeCriteria record only ids, modes, count, and digest — never raw text.
    const serialized = JSON.stringify(result.settings);
    expect(serialized).not.toContain("Secret prompt prose from spec");
    expect(serialized).not.toContain("Tool guidance prose");
    expect(serialized).not.toContain("Criteria text kept out of provenance");
    expect(result.settings?.["prompts"]).toEqual({
      value: {
        "explorer.role.task": {
          mode: "append",
          digest: createHash("sha256").update("Secret prompt prose from spec").digest("hex")
        }
      },
      setBy: "fluxnode",
      entries: { "explorer.role.task": { setBy: "fluxnode" } }
    });
    expect(result.settings?.["tools"]).toEqual({
      value: {
        "core.complete": {
          mode: "append",
          digest: createHash("sha256").update("Tool guidance prose").digest("hex")
        }
      },
      setBy: "fluxnode",
      entries: { "core.complete": { setBy: "fluxnode" } }
    });
    expect(result.settings?.["judgeCriteria"]).toEqual({
      value: {
        count: 1,
        digest: createHash("sha256").update(canonicalJson(["Criteria text kept out of provenance"])).digest("hex")
      },
      setBy: "fluxnode"
    });

    // result.offline.settings is derived from provenance with exact shape.
    expect(result.offline?.settings).toEqual({
      recordings: { value: false, setBy: "server" },
      offlineEngine: { value: false, setBy: "run" }
    });
    expect(Object.keys(result.offline!.settings.recordings)).toEqual(["value", "setBy"]);
    expect(Object.keys(result.offline!.settings.offlineEngine)).toEqual(["value", "setBy"]);
  });

  it("reads startingHumanness via fallback without setting callerOptions.humanness, and uses clientSettings.startingHumanness when context.humanness is absent", async () => {
    const service = {};
    const panel = new SettingsPanelStore();
    SettingsBinding.bind(service, { panel });
    const spec = specOf();
    const registered: FluxNodeRegisteredSpec = {
      name: spec.name, specHash: "b".repeat(64), spec, projectId: "p1", flowId: "f1", flowPath: "nodes/library/find-loans", registeredAt: 1
    };
    const run = new FluxNodeRun(
      "fnr-humanness",
      { name: spec.name, specHash: registered.specHash, projectId: "p1", flowId: "f1", flowPath: registered.flowPath },
      { inputs: { title: "Atlas" }, context: { clientSettings: { startingHumanness: 42 } } },
      "/events",
      () => 1_000
    );
    const seen: Parameters<typeof fakeRunContext>[1] = [];
    const { result } = await runFluxNode(fakeRunContext(service, seen), run, registered, "resume.fnr-humanness");
    expect(seen[0]?.attemptRequest?.humanness).toBe(42);
    expect("humanness" in (seen[0]?.callerOptions ?? {})).toBe(false);
    expect(result.settings?.["humanness"]).toEqual({ value: 42, setBy: "client", via: "startingHumanness" });
    expect(fluxNodeCallerSettingsLayers({ context: { humanness: 0, clientSettings: { startingHumanness: 42 } } }).client).toEqual({
      values: { startingHumanness: 0 }
    });
  });

  it("records applied provenance when retries are raised to the floor or auto judge promotes to always", async () => {
    const service = {};
    const spec = specOf({ outputs: { type: "object", properties: { title: { type: "string" } } } });
    const registered: FluxNodeRegisteredSpec = {
      name: spec.name, specHash: "c".repeat(64), spec, projectId: "p1", flowId: "f1", flowPath: "nodes/library/find-loans", registeredAt: 1
    };
    const run = new FluxNodeRun(
      "fnr-applied",
      { name: spec.name, specHash: registered.specHash, projectId: "p1", flowId: "f1", flowPath: registered.flowPath },
      { inputs: { title: "Atlas" }, options: { retries: 1 } },
      "/events",
      () => 1_000
    );
    const seen: Parameters<typeof fakeRunContext>[1] = [];
    const { result } = await runFluxNode(fakeRunContext(service, seen), run, registered, "resume.fnr-applied");
    expect(result.settings?.["retries"]).toEqual({
      value: 1,
      setBy: "run",
      applied: { value: 3, why: "Retries are at least 3." }
    });
    expect(result.settings?.["judge"]).toEqual({
      value: "auto",
      setBy: "default",
      applied: { value: "always", why: "Declared outputs have no check function, so auto runs the judge." }
    });
    expect(fluxNodeRunSettingsProvenance({ retries: { value: 4, setBy: "default" } })["retries"]).toEqual({ value: 4, setBy: "default" });
  });

  it("isolates concurrent run-settings frames across overlapping runs", async () => {
    const service = {};
    const spec = specOf();
    const registered: FluxNodeRegisteredSpec = {
      name: spec.name, specHash: "d".repeat(64), spec, projectId: "p1", flowId: "f1", flowPath: "nodes/library/find-loans", registeredAt: 1
    };
    const target = { name: spec.name, specHash: registered.specHash, projectId: "p1", flowId: "f1", flowPath: registered.flowPath };
    const seen: Parameters<typeof fakeRunContext>[1] = [];
    const ctx = fakeRunContext(service, seen, 20);
    await Promise.all([
      runFluxNode(ctx, new FluxNodeRun("fnr-a", target, { inputs: { title: "Atlas" }, overrides: { deadlines: { llmCallMs: 11_000 } } }, "/events", () => 1000), registered, "resume.fnr-a"),
      runFluxNode(ctx, new FluxNodeRun("fnr-b", target, { inputs: { title: "Atlas" }, overrides: { deadlines: { llmCallMs: 22_000 } } }, "/events", () => 1000), registered, "resume.fnr-b")
    ]);
    expect(new Set(seen.map((each) => each.insideSetting))).toEqual(new Set([11_000, 22_000]));
  });

  it("raises a resumed run's budget from the resolved lower-layer budgetUsd", async () => {
    const service = {} as unknown as AutomationStudioService;
    const panel = new SettingsPanelStore();
    SettingsBinding.bind(service, { server: { values: { budgetUsd: 2 }, from: "fluxiq.settings.json" }, panel });
    const spec = specOf();
    const registered: FluxNodeRegisteredSpec = {
      name: spec.name,
      specHash: "f".repeat(64),
      spec,
      projectId: "p1",
      flowId: "f1",
      flowPath: "nodes/library/find-loans",
      registeredAt: 1
    };
    const homes = { of: () => ({ find: async () => ({ found: registered }) }) } as unknown as FluxNodeHomes;
    const runs = new FluxNodeRunRegistry(createMemoryFluxNodeRunStore(), () => 1000);
    const run = new FluxNodeRun(
      "fnr-budget",
      { name: registered.name, specHash: registered.specHash, projectId: registered.projectId, flowId: registered.flowId, flowPath: registered.flowPath },
      { inputs: { title: "Atlas" } },
      "/events",
      () => 1000
    );
    runs.add(run, registered, async () => {
      await runFluxNode(fakeRunContext(service), run, registered, "resume.fnr-budget");
    });
    const held = runs.get("fnr-budget")!;
    await held.finished;
    run.end({
      runId: "fnr-budget",
      name: registered.name,
      specHash: registered.specHash,
      flowId: registered.flowId,
      flowPath: registered.flowPath,
      status: "budget_out",
      resumeHandle: "resume.fnr-budget",
      verdict: { label: "unverified" },
      path: "explored",
      cost: { calls: 0, tokens: 0, usd: 0 },
      timings: { startedAt: 1000, endedAt: 1001, durationMs: 1 }
    } as FluxNodeRunResult);

    const parsed = parseFluxNodeRunRequest({ resumeHandle: "resume.fnr-budget", addBudgetUsd: 1.5 });
    if (!parsed.ok) throw new Error("bad resume request");
    const target = await fluxNodeTargetOf({ service, homes, runs, startLocationOf: () => undefined }, { principal: "owner", policy: "FluxNodeRunner", via: "open_mode" }, parsed.value);
    if ("refusal" in target) throw new Error(JSON.stringify(target.refusal));
    expect(target.carried.options?.budgetUsd).toBe(3.5);

    // Also verifies the fallback path in `raised` when `run.budgetUsd` is absent (re-resolves lower layers).
    run.budgetUsd = undefined;
    run.settings = undefined;
    const fallbackTarget = await fluxNodeTargetOf({ service, homes, runs, startLocationOf: () => undefined }, { principal: "owner", policy: "FluxNodeRunner", via: "open_mode" }, parsed.value);
    if ("refusal" in fallbackTarget) throw new Error(JSON.stringify(fallbackTarget.refusal));
    expect(fallbackTarget.carried.options?.budgetUsd).toBe(3.5);
  });
});
