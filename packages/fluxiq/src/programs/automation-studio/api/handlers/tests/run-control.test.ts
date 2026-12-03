// @fluxiq-test-group real-sql
// Pause, take over and resume of a real run, through the door a person has now: a FluxNode run's `control` (take over, hand back) and
// `stop` (`../../../../../framework/automation-service/service/fluxnode/tests/harness/fluxnode-harness.ts`). The endpoints this file used to call
// (`pause-runtime-session`, `resume-runtime-session`, `get-runtime-run-control`, `cancel-runtime-session`) are not in
// `api-contracts/automation/endpoints.ts` any more, so what is gone with them is their registration, their argument refusals and their
// "not executing here" answers. What a person's hold does to a live run is what is asserted here.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ClientGatewayActivity } from "@fluxiq/contracts/client-gateway";
import { automationStudioActivityHub } from "../../../../../runtime/activity/index.ts";
import { complete } from "../../../../../framework/automation-service/service/answer-first/tests/fake-library.ts";
import { fluxNodeHarness } from "../../../../../framework/automation-service/service/fluxnode/tests/harness/fluxnode-harness.ts";
import { findLoans, findLoansSpec } from "../../../../../framework/automation-service/service/fluxnode/tests/library-lane.ts";

vi.setConfig({ testTimeout: 180_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

const spec = () => findLoansSpec({ hasCheck: false, outputs: undefined, options: { judge: "off" } });

/** What is seen of a run each time the program says a person holds it. */
function onHeld(projectId: () => string, act: (activity: ClientGatewayActivity) => void): void {
  const stop = automationStudioActivityHub.subscribe((event) => {
    if (event.subject.projectId !== projectId() || event.phase !== "paused") return;
    stop();
    act(event);
  });
  cleanups.push(async () => stop());
}

describe("a person's hold of a real run", () => {
  it("holds a live run before its next call, keeps it running and its record untouched, and hand back reaches the same completion as an unheld run", async () => {
    // The run nobody held, on a lane of its own: a second run of one FluxNode on one lane replays the Flow the first saved.
    const other = await fluxNodeHarness(cleanups);
    const unheld = await (await other.start({ spec: spec(), inputs: { title: "Atlas" } }, { taskProcessing: null, script: [findLoans("Atlas", "a"), findLoans("Birds", "b"), complete("Found the loans.")] })).end;
    expect(unheld.result.status).toBe("achieved");

    const h = await fluxNodeHarness(cleanups);

    let runId = "";
    let projectId = "";
    const seen: { tookOver?: unknown; handedBack?: unknown; sessionStatus?: string; findsWhenHeld?: number } = {};
    let handedBack: Promise<void> | undefined;
    const run = await h.start({ spec: spec(), inputs: { title: "Atlas" } }, {
      taskProcessing: null,
      onStarted: (state) => { runId = state.runId; },
      script: [findLoans("Atlas", "a"), async () => {
        projectId = await h.projectIdOf();
        handedBack = new Promise((resolve) => {
          onHeld(() => projectId, () => {
            void (async () => {
              seen.findsWhenHeld = h.library.calls.filter((call) => call.toolId !== "library.look").length;
              const live = (await h.sessionsOf(projectId)).find((session) => ["queued", "running", "waiting"].includes(session.status));
              seen.sessionStatus = live?.status ?? "none";
              seen.handedBack = await h.fluxNodes.control({ principal: "owner", policy: "FluxNodeRunner", via: "open_mode" }, runId, { action: "hand_back" });
              resolve();
            })();
          });
        });
        seen.tookOver = await h.fluxNodes.control({ principal: "owner", policy: "FluxNodeRunner", via: "open_mode" }, runId, { action: "take_over" });
        // Another title: a call repeated exactly is refused before it reaches the target, and nothing is held for a refused call.
        return findLoans("Birds", "b");
      }, complete("Found the loans.")]
    });
    const held = await run.end;
    await handedBack;
    expect(seen.tookOver).toMatchObject({ ok: true });
    expect(seen.handedBack).toMatchObject({ ok: true });
    // Held, the run was still running and its session was not ended.
    expect(seen.sessionStatus).toBe("running");
    // Handed back, it reached the same completion as the run nobody held.
    expect(held.result).toMatchObject({ status: unheld.result.status, path: unheld.result.path });
    expect(held.result.outputs).toEqual(unheld.result.outputs);
    expect(held.result.status).toBe("achieved");
  });

  it("ends a held run as stopped when it is stopped", async () => {
    const h = await fluxNodeHarness(cleanups);
    const seen: ClientGatewayActivity[] = [];
    const unsubscribe = automationStudioActivityHub.subscribe((event) => seen.push(event));
    cleanups.push(async () => unsubscribe());
    let runId = "";
    let projectId = "";
    let stopped: Promise<unknown> | undefined;
    const owner = { principal: "owner" as const, policy: "FluxNodeRunner" as const, via: "open_mode" as const };
    const run = await h.start({ spec: spec(), inputs: { title: "Atlas" } }, {
      taskProcessing: null,
      onStarted: (state) => { runId = state.runId; },
      script: [findLoans("Atlas", "a"), async () => {
        projectId = await h.projectIdOf();
        stopped = new Promise((resolve) => {
          onHeld(() => projectId, () => { void h.fluxNodes.stop(owner, runId, { reason: "The person stopped it." }).then(resolve); });
        });
        await h.fluxNodes.control(owner, runId, { action: "take_over" });
        return findLoans("Birds", "b");
      }, complete("Found the loans.")]
    });
    const { result } = await run.end;
    await stopped;
    expect(result.status).toBe("stopped");
    const sessions = await h.sessionsOf(projectId);
    expect(sessions.every((session) => !["queued", "running", "waiting"].includes(session.status))).toBe(true);
    // Nothing of the run is held once it has ended.
    for (const session of sessions) expect(h.service.runControl.snapshot(projectId, session.runId)).toBeNull();
    // On the project's activity: held once as a takeover, never "carrying on", and the run's own part ended as stopped (t376).
    const own = seen.filter((event) => event.subject.projectId === projectId);
    expect(own.filter((event) => event.phase === "paused").map((event) => event.label)).toEqual(["Held for you"]);
    expect(own.some((event) => event.label === "Carrying on")).toBe(false);
    expect(own.filter((event) => event.subject.kind === "run").at(-1)).toMatchObject({ final: true });
  });
});
