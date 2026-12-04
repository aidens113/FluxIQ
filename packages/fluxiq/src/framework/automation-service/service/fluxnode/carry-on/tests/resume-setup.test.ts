// @fluxiq-test-group real-sql
// A carried-on attempt that meets a setup step keeps its record (t1131 finding 13), on the real service with a scripted
// model and the lending library (`../../tests/library-lane.ts`): the run's result names the attempt it opened or was to
// carry on, whatever time that attempt first started, with what it spent, did and found, and says truly whether it
// worked in this run. No live model, no browser, no money.
import type { FluxNodeRunRequest, FluxNodeRunResult } from "@fluxiq/contracts/fluxnode";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AutomationStudioLlmProviderError } from "../../../../../../runtime/models/failures/index.ts";
import { complete, toolCall } from "../../../answer-first/tests/fake-library.ts";
import { findLoans, findLoansSpec, fluxNodeLane } from "../../tests/library-lane.ts";

vi.setConfig({ testTimeout: 180_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

const BY_TITLE = { process: { where: [{ field: "title", contains: { $input: "title", test: "Atlas" } }], columns: ["title", "due"] } };
/** The model's own declaration of the result, so what it found is the attempt's result from then on. */
const declare = () => toolCall("declare", "core.set_result_processing", { ...BY_TITLE, why: "List the loans with that title." });
const NO_ATTEMPT = "The run did not start an attempt, so the offline engine had nothing to check.";
const keyRejected = (): never => { throw new AutomationStudioLlmProviderError("llm.provider_auth_failed", "refused", false, 401); };
const spec = (judge: "off" | "always") => findLoansSpec({ hasCheck: false, outputs: undefined, options: { judge } });

function expectWaitsForSetup(result: FluxNodeRunResult): void {
  expect(result).toMatchObject({ status: "waiting_for_person", waitingReason: "setup", resumeHandle: expect.any(String) });
}

describe("a carried-on attempt that meets a setup step", () => {
  it("t1131 finding 13: keeps its attempt, spend and rows on the run that carried it on, and goes on from there", async () => {
    const lane = await fluxNodeLane(cleanups);
    const first = await lane.run({ spec: spec("off"), inputs: { title: "Atlas" } }, { script: [findLoans("Atlas"), declare(), keyRejected] });
    expectWaitsForSetup(first.result);
    expect(first.result).toMatchObject({ attemptId: expect.any(String) });
    expect(first.result.cost.calls).toBeGreaterThan(0);
    expect(first.result.datasets).toHaveLength(1);

    // Its key is still rejected: the attempt worked again in this run, and the run says what it has altogether.
    const again = await lane.run({ resumeHandle: first.result.resumeHandle! } as FluxNodeRunRequest, { script: [findLoans("Atlas", "find-again"), keyRejected] });
    expectWaitsForSetup(again.result);
    expect(again.result.attemptId).toBe(first.result.attemptId);
    expect(again.result.cost.calls).toBeGreaterThan(first.result.cost.calls);
    expect(again.result.cost.usd).toBeGreaterThan(first.result.cost.usd);
    expect(again.result.datasets).toHaveLength(1);
    expect(again.result.offline?.note).not.toBe(NO_ATTEMPT);
    const evidence = await lane.fluxNodes.evidence({ principal: "owner", policy: "FluxNodeRunner", via: "open_mode" }, again.result.runId);
    expect(evidence).toMatchObject({ ok: true, value: { attempts: [{ attemptId: first.result.attemptId }] } });

    const done = await lane.run({ resumeHandle: again.result.resumeHandle! } as FluxNodeRunRequest, { script: [complete("Found the loans.")] });
    expect(done.result).toMatchObject({ status: "achieved", attemptId: first.result.attemptId });
    expect(JSON.stringify(done.result.outputs)).toContain("Atlas of Rivers");
  });

  it("t1131 finding 13: one that never reached its attempt still names the one it was to carry on, so the next resume carries that one", async () => {
    const noModel = { on: false };
    const lane = await fluxNodeLane(cleanups, { noModel });
    const first = await lane.run({ spec: spec("always"), inputs: { title: "Atlas" } }, { taskProcessing: BY_TITLE, script: [findLoans("Atlas"), keyRejected] });
    expectWaitsForSetup(first.result);

    noModel.on = true;
    const unreached = await lane.run({ resumeHandle: first.result.resumeHandle! } as FluxNodeRunRequest, { script: [] });
    expectWaitsForSetup(unreached.result);
    expect(unreached.result.attemptId).toBe(first.result.attemptId);
    expect(unreached.result.cost).toEqual(first.result.cost);
    // The attempt is there, and did nothing in this run: both are said.
    expect(unreached.result.offline?.note).toBe(NO_ATTEMPT);

    noModel.on = false;
    const done = await lane.run({ resumeHandle: unreached.result.resumeHandle! } as FluxNodeRunRequest, { taskProcessing: BY_TITLE, script: [complete("Found the loans.")] });
    expect(done.result).toMatchObject({ status: "achieved", attemptId: first.result.attemptId });
    expect(JSON.stringify(done.result.outputs)).toContain("Atlas of Rivers");
  });

  it("t1131 finding 13: a first run that never started an attempt still names none", async () => {
    const lane = await fluxNodeLane(cleanups, { noModel: { on: true } });
    const run = await lane.run({ spec: spec("always"), inputs: { title: "Atlas" } }, { script: [] });
    expectWaitsForSetup(run.result);
    expect(run.result.attemptId).toBeUndefined();
    expect(run.result).toMatchObject({ cost: { calls: 0 }, offline: { note: NO_ATTEMPT } });
  });
});
