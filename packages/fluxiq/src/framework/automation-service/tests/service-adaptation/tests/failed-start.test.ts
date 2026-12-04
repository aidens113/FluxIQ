// @fluxiq-test-group real-sql
// A FluxNode run that ends without its result must not stay active, and must hand back what it held. Where this differs from the removed
// `runRuntimeSession` version, whose subject was an adaptive run whose START threw:
// - a start that throws after reading the Flow's run history, router or sessions (`listFlowRunSummaries`, `getFlowRouter`,
//   `listRuntimeSessions` made to fail): a FluxNode run's start reads none of them (its Flow is the one its own attempt makes), and the
//   adaptive admission those reads fed ("Only one adaptive runtime run can be active per project") is asserted where it lives,
//   `../../../service/runtime-session/tests/admission.test.ts`; nothing admits a FluxNode run as an adaptive one;
// - an idempotent run refused when the session listing cannot be read: a FluxNode's key is claimed in its run store and in the
//   durable claim, not read from the session listing (`../../../service/fluxnode/tests/idempotency.test.ts`);
// - a cancellation recorded before the start threw being kept (`cancellation` metadata, no `runFailure`): a run is stopped as the
//   program's Stop does and its reason kept on the session (`../../service-flows/tests/runs.test.ts`, the stopped run), and a stopped run is
//   never marked failed after it (`../../../service/fluxnode/tests/run-registry/tests/run-registry-shutdown.test.ts`).
// What remains of the claim is asserted here on a real FluxNode run: it ends, its session is left ended, and every project database lease it
// took is handed back, whether the program stops it or the host has no model for it.
import { afterEach, describe, expect, it, vi } from "vitest";
import { AutomationStudioProjectDatabasePool, type AutomationStudioProjectDatabaseLease } from "../../../../persistence/automation/index.ts";
import { fluxNodeHarness } from "../../../service/fluxnode/tests/harness/fluxnode-harness.ts";
import { findLoansSpec } from "../../../service/fluxnode/tests/library-lane.ts";

vi.setConfig({ testTimeout: 180_000, hookTimeout: 180_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

/** Counts the project database leases taken from now on that have not been released. */
function leasesOutstanding(): { taken: number; count(): number } {
  const open = new Set<AutomationStudioProjectDatabaseLease>();
  const state = { taken: 0, count: () => open.size };
  const acquire = AutomationStudioProjectDatabasePool.prototype.acquire;
  vi.spyOn(AutomationStudioProjectDatabasePool.prototype, "acquire").mockImplementation(async function (this: AutomationStudioProjectDatabasePool, projectId: string) {
    const lease = await acquire.call(this, projectId);
    state.taken += 1;
    open.add(lease);
    return {
      ...lease,
      release: async () => {
        open.delete(lease);
        await lease.release();
      }
    };
  });
  return state;
}

describe("a FluxNode run that ends without its result", () => {
  it("is left ended, not queued or running, and releases every project database lease it took, when the program stops it", async () => {
    const outstanding = leasesOutstanding();
    const h = await fluxNodeHarness(cleanups);
    const held = await h.hold();
    await held.cancel();

    expect(outstanding.taken).toBeGreaterThan(0);
    const sessions = await h.sessionsOf(held.projectId);
    expect(sessions.length).toBeGreaterThan(0);
    expect(sessions.filter((session) => ["queued", "running"].includes(session.status))).toEqual([]);
    expect(outstanding.count()).toBe(0);
  });

  it("releases every project database lease it took when the host has no model for it, and leaves no session running", async () => {
    const outstanding = leasesOutstanding();
    const noModel = { on: true };
    const h = await fluxNodeHarness(cleanups, { noModel });
    const run = await h.start({ spec: findLoansSpec(), inputs: { title: "Atlas" } });
    const { result } = await run.end;

    expect(result).toMatchObject({ status: "waiting_for_person", waitingReason: "setup" });
    const sessions = await h.sessionsOf(await h.projectIdOf());
    expect(sessions.filter((session) => ["queued", "running"].includes(session.status))).toEqual([]);
    expect(outstanding.count()).toBe(0);
  });
});
