// @fluxiq-test-group real-sql
// End-to-end 7-layer settings provenance, unchanged offline.settings shape, and fluxNodeRunId attempt linkage
// on the real AutomationStudioService and FluxNode service (`../../library-lane.ts`).
import { parseFluxNodeRunResult } from "@fluxiq/contracts/fluxnode";
import { afterEach, describe, expect, it, vi } from "vitest";
import { complete } from "../../../../answer-first/tests/fake-library.ts";
import { automationStudioAnswerFirstAttemptStoreOf } from "../../../../answer-first/attempt-store/index.ts";
import { SettingsBinding, SettingsPanelStore } from "../../../../../../settings/index.ts";
import { findLoans, findLoansSpec, fluxNodeLane, person } from "../../library-lane.ts";

vi.setConfig({ testTimeout: 180_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

const ANA = person("user.ana");
const ATLAS = { process: { where: [{ field: "title", contains: { $input: "title", test: "Atlas" } }], columns: ["title", "due"] } };

describe("real FluxNode service runs with 7-layer settings and attempt linkage", () => {
  it("records settings provenance across all 7 layers, keeps offline.settings unchanged, and links fluxNodeRunId on the attempt record", async () => {
    const lane = await fluxNodeLane(cleanups);
    const project = await lane.service.createProject({ name: "Settings home", domainId: "library" });
    const spec = findLoansSpec({
      hasCheck: false,
      outputs: undefined,
      options: { retries: 4 },
      overrides: { pace: { minStepGapMs: 5 } }
    });

    const panel = new SettingsPanelStore();
    SettingsBinding.bind(lane.service, {
      server: { values: { "deadlines.llmCallMs": 28_000, recordings: false }, from: "fluxiq.settings.json" },
      panel
    });
    await panel.setWorkspace({ "retryWaits.perNodeMs": 15_000 });
    await panel.setProject(project.id, { timeoutMs: 120_000 });

    const run = await lane.run(
      {
        spec,
        inputs: { title: "Atlas" },
        options: { judge: "off", offlineEngine: false },
        context: {
          home: { projectId: project.id },
          clientSettings: { budgetUsd: 0.25, startingHumanness: 20 }
        }
      },
      { caller: ANA, taskProcessing: ATLAS, script: [findLoans("Atlas"), complete("Found the loans.")] }
    );

    expect(parseFluxNodeRunResult(run.result).ok).toBe(true);
    expect(run.result.status).toBe("achieved");
    expect(run.result.settings?.["deadlines.judgeMs"]).toMatchObject({ setBy: "default" });
    expect(run.result.settings?.["deadlines.llmCallMs"]).toEqual({ value: 28_000, setBy: "server", from: "fluxiq.settings.json" });
    expect(run.result.settings?.["recordings"]).toEqual({ value: false, setBy: "server", from: "fluxiq.settings.json" });
    expect(run.result.settings?.["retryWaits.perNodeMs"]).toEqual({ value: 15_000, setBy: "workspace" });
    expect(run.result.settings?.["timeoutMs"]).toEqual({ value: 120_000, setBy: "project" });
    expect(run.result.settings?.["budgetUsd"]).toEqual({ value: 0.25, setBy: "client" });
    expect(run.result.settings?.["humanness"]).toEqual({ value: 20, setBy: "client", via: "startingHumanness" });
    expect(run.result.settings?.["retries"]).toEqual({ value: 4, setBy: "fluxnode" });
    expect(run.result.settings?.["pace.minStepGapMs"]).toEqual({ value: 5, setBy: "fluxnode" });
    expect(run.result.settings?.["judge"]).toEqual({ value: "off", setBy: "run" });
    expect(run.result.settings?.["offlineEngine"]).toEqual({ value: false, setBy: "run" });

    // offline.settings stays in the exact two-key shape.
    expect(run.result.offline?.settings).toEqual({
      recordings: { value: false, setBy: "server" },
      offlineEngine: { value: false, setBy: "run" }
    });

    // Attempt record carries fluxNodeRunId linking back to this FluxNode run.
    const attempts = automationStudioAnswerFirstAttemptStoreOf(lane.service, {
      paths: lane.service.projectPaths,
      flows: lane.service.flowPaths,
      projects: lane.service.projects
    });
    const stored = await attempts.get(run.result.projectId!, run.result.flowId, run.result.attemptId!);
    expect(stored?.fluxNodeRunId).toBe(run.result.runId);
  });

  it("records settings provenance on real pipeline runs too", async () => {
    const lane = await fluxNodeLane(cleanups);
    const panel = new SettingsPanelStore();
    SettingsBinding.bind(lane.service, {
      server: { values: { budgetUsd: 3, timeoutMs: 90_000 }, from: "fluxiq.settings.json" },
      panel
    });
    await panel.setWorkspace({ retries: 5 });

    const run = await lane.run({
      pipeline: {
        name: "library.limit-items",
        source: { kind: "input", field: "items" },
        steps: [{ id: "limit", kind: "limit", count: 1 }]
      },
      inputs: { items: [{ n: 1 }, { n: 2 }] },
      options: { budgetUsd: 4 }
    });

    expect(parseFluxNodeRunResult(run.result).ok).toBe(true);
    expect(run.result.status).toBe("achieved");
    expect(run.result.outputs).toEqual([{ n: 1 }]);
    expect(run.result.settings?.["budgetUsd"]).toEqual({ value: 4, setBy: "run" });
    expect(run.result.settings?.["timeoutMs"]).toEqual({ value: 90_000, setBy: "server", from: "fluxiq.settings.json" });
    expect(run.result.settings?.["retries"]).toEqual({ value: 5, setBy: "workspace" });
  });
});
