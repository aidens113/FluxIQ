// @fluxiq-test-group real-sql
// A person's stop, pause and resume of a FluxNode run are written to the run's trace episode, as they were before the FluxNode API
// replaced the panel's handlers (`../trace.ts`): the helper itself, a take over and hand back through `fluxNodeRunControl`, and a
// Stop through the real FluxNode service on a run whose attempt holds its Flow's episode open.
import { afterEach, describe, expect, it, vi } from "vitest";
import { AutomationStudioGatewayTraceInstallation } from "../../../../../../runtime/recording/gateway-trace/index.ts";
import { newEpisodes, storedEvents } from "../../../../../../runtime/recording/gateway-trace/tests/episode-builders.ts";
import { AutomationStudioRunControlRegistry } from "../../../../run-control/index.ts";
import { complete, LOOK_TOOL, toolCall } from "../../../answer-first/tests/fake-library.ts";
import { FluxNodeRun } from "../../fluxnode-run.ts";
import { findLoans, findLoansSpec, fluxNodeLane, OWNER } from "../../tests/library-lane.ts";
import { fluxNodeRecordRunControl, fluxNodeRunControl } from "../index.ts";

vi.setConfig({ testTimeout: 180_000 });

const target = { name: "library.renew", specHash: "a".repeat(64), projectId: "project-1", flowId: "flow-1", flowPath: "nodes/library/renew" };
const cleanups: (() => Promise<void>)[] = [];
let uninstall: (() => void) | undefined;
afterEach(async () => {
  uninstall?.();
  uninstall = undefined;
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

type Harness = ReturnType<typeof newEpisodes>;

/** Every `run_control` payload any episode recorded, in order (a run's episodes are few, and their ids run on from trace-1). */
async function runControlsOf({ stores }: Harness): Promise<unknown[]> {
  const found: unknown[] = [];
  for (const store of stores.values()) for (let id = 1; id <= 12; id += 1) {
    for (const event of await storedEvents(store, `trace-${id}`)) if (event.messageType === "control.run_control" && event.payload.encoding === "json") found.push(event.payload.value);
  }
  return found;
}

/** The `run_control` payloads an episode of the Flow recorded while `work` ran inside it. */
async function recordedWhile(work: () => Promise<void> | void): Promise<unknown[]> {
  const harness = newEpisodes();
  uninstall = AutomationStudioGatewayTraceInstallation.install(harness.episodes);
  await harness.episodes.run({ projectId: "project-1", flowId: "flow-1", episodeId: "build.1", activity: "exploration", context: { schema: { name: "automation-studio.run-context", version: "1" }, value: {} } }, async () => { await work(); });
  return await runControlsOf(harness);
}

describe("a FluxNode run's stop, pause and resume in its trace", () => {
  it("are written into the open episode of the run's Flow, with who stopped it", async () => {
    const run = new FluxNodeRun("fnr-1", target, { inputs: {} }, "/events", Date.now);
    const written = await recordedWhile(() => {
      fluxNodeRecordRunControl(run, { action: "cancel", reason: "Not needed.", byPerson: true });
    });
    expect(written).toEqual([{ action: "cancel", reason: "Not needed.", byPerson: true, projectId: "project-1", flowId: "flow-1", runId: "fnr-1" }]);
  });

  it("write nothing with no episode open for the Flow or no tracing installed, and do not throw", async () => {
    const run = new FluxNodeRun("fnr-1", { ...target, flowId: "another" }, { inputs: {} }, "/events", Date.now);
    expect(await recordedWhile(() => { fluxNodeRecordRunControl(run, { action: "resume", afterManualAction: true }); })).toEqual([]);
    expect(() => fluxNodeRecordRunControl(run, { action: "resume", afterManualAction: true })).not.toThrow();
  });

  it("take over is written as a pause and hand back as a resume", async () => {
    const runControl = new AutomationStudioRunControlRegistry();
    const service = { runControl, instructionAuthority: { resume: async (projectId: string, runId: string, input: { afterManualAction?: boolean }) => runControl.resume(projectId, runId, input) } } as unknown as Parameters<typeof fluxNodeRunControl>[0];
    const run = new FluxNodeRun("fnr-1", target, { inputs: {} }, "/events", Date.now);
    runControl.open("project-1", "session.1");
    run.sessionRunIds.push("session.1");
    const written = await recordedWhile(async () => {
      expect(await fluxNodeRunControl(service, run, { action: "take_over" })).toBeUndefined();
      expect(await fluxNodeRunControl(service, run, { action: "hand_back" })).toBeUndefined();
    });
    expect(written).toEqual([
      { action: "pause", holder: "person", reason: "A person took the run over.", projectId: "project-1", flowId: "flow-1", runId: "fnr-1" },
      { action: "resume", afterManualAction: true, projectId: "project-1", flowId: "flow-1", runId: "fnr-1" }
    ]);
  });

  it("a Stop through the FluxNode service is written to the attempt's own episode", async () => {
    const harness = newEpisodes();
    uninstall = AutomationStudioGatewayTraceInstallation.install(harness.episodes);
    const lane = await fluxNodeLane(cleanups);
    let stopping: Promise<unknown> | undefined;
    let runId = "";
    await lane.run({ spec: findLoansSpec(), inputs: { title: "Atlas" } }, {
      onStarted: (state) => { runId = state.runId; },
      script: [findLoans("Atlas"), () => {
        stopping = lane.fluxNodes.stop(OWNER, runId, { reason: "The program is shutting down." });
        return toolCall("look", LOOK_TOOL, {});
      }, complete("Stopped.")]
    });
    await stopping;
    expect(await runControlsOf(harness)).toEqual([expect.objectContaining({ action: "cancel", runId, byPerson: false, reason: "The program is shutting down." })]);
  });
});
