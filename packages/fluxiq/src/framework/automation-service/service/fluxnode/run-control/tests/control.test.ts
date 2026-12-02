// A person's take over and hand back of a FluxNode run (t1114 I-2), on the service's run control: the live
// session the run's attempt works under is held for the person, and let go after their steps.
import { describe, expect, it } from "vitest";
import { AutomationStudioRunControlRegistry } from "../../../../run-control/index.ts";
import { FluxNodeRun } from "../../fluxnode-run.ts";
import { fluxNodeRunControl } from "../index.ts";

const target = { name: "library.renew", specHash: "a".repeat(64), projectId: "project.1", flowId: "flow.1", flowPath: "nodes/library/renew" };

function harness() {
  const runControl = new AutomationStudioRunControlRegistry();
  const resumed: unknown[] = [];
  const resume = async (projectId: string, runId: string, input: { afterManualAction?: boolean }) => {
    resumed.push({ projectId, runId, input });
    return runControl.resume(projectId, runId, input);
  };
  const service = { runControl, instructionAuthority: { resume } };
  const run = new FluxNodeRun("fnr-1", target, { inputs: {} }, "/events", Date.now);
  return { runControl, resumed, service: service as unknown as Parameters<typeof fluxNodeRunControl>[0], run };
}

describe("fluxNodeRunControl", () => {
  it("with no session live here, nothing is held and the person is told so", async () => {
    const { service, run } = harness();
    run.sessionRunIds.push("session.gone");
    expect(await fluxNodeRunControl(service, run, { action: "take_over" })).toMatchObject({ code: "invalid_request", message: expect.stringMatching(/at a step that can be handed over/u) });
  });

  it("take over holds the newest live session for the person; hand back lets it go after their steps", async () => {
    const { service, runControl, resumed, run } = harness();
    runControl.open("project.1", "session.old");
    runControl.open("project.1", "session.now");
    run.sessionRunIds.push("session.old", "session.now");
    expect(await fluxNodeRunControl(service, run, { action: "take_over" })).toBeUndefined();
    expect(runControl.snapshot("project.1", "session.now")).toMatchObject({ holder: "person" });
    expect(runControl.snapshot("project.1", "session.old")).not.toMatchObject({ holder: "person" });
    expect(await fluxNodeRunControl(service, run, { action: "hand_back" })).toBeUndefined();
    expect(resumed).toEqual([{ projectId: "project.1", runId: "session.now", input: { afterManualAction: true } }]);
  });

  it("an ended run has nothing to hand over", async () => {
    const { service, run } = harness();
    run.end({ runId: "fnr-1", name: target.name, specHash: target.specHash, flowId: target.flowId, flowPath: target.flowPath, status: "stopped", verdict: { label: "unverified" }, path: "explored", cost: { calls: 0, tokens: 0, usd: 0 }, timings: { startedAt: 1, endedAt: 2, durationMs: 1 } });
    expect(await fluxNodeRunControl(service, run, { action: "take_over" })).toMatchObject({ code: "run_ended" });
  });
});
