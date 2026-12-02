// @fluxiq-test-group real-sql
// The offline engine's endings inside FluxNode runs (t1114 phase C, item 2), on the real service with a scripted model
// and the lending library (`../../library-lane.ts`): recordings that exist but cannot be read fail the run with the
// cause, said on the run's own stream, once the attempt's answer is stored (the build's code is
// `flow_bootstrap.offline_engine_failed`, `answer-first/offline-engine/tests/engine-failure.test.ts`), and its result
// carries the attempt, what it spent and the `offline` block that says why (`../../../run-fluxnode.ts`); and the engine
// turned off by the FluxNode's own options is a plain note naming that level, and the run carries on to its result. A
// lending library is none of the Lab's realistic scenarios.
import { afterEach, describe, expect, it, vi } from "vitest";
import { complete } from "../../../../answer-first/tests/fake-library.ts";
import { automationStudioFlowRecordingsOf } from "../../../../flow-recordings/index.ts";
import { findLoans, findLoansSpec, fluxNodeLane, person } from "../../library-lane.ts";

vi.setConfig({ testTimeout: 300_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

const ANA = person("user.ana");
const ATLAS = { process: { where: [{ field: "title", contains: { $input: "title", test: "Atlas" } }], columns: ["title", "due"] } };
const unchecked = findLoansSpec({ hasCheck: false, outputs: undefined, options: { judge: "off" } });

describe("the offline engine inside a FluxNode run", () => {
  it("fails the run with the cause when the Flow's recordings cannot be read, after the attempt's answer is stored", async () => {
    const lane = await fluxNodeLane(cleanups);
    const list = vi.spyOn(automationStudioFlowRecordingsOf(lane.service), "list").mockRejectedValue(new Error("recording store unreadable"));
    const run = await lane.run({ spec: unchecked, inputs: { title: "Atlas" } }, { caller: ANA, taskProcessing: ATLAS, script: [findLoans("Atlas"), complete("Found the loans.")] });
    expect(list).toHaveBeenCalled();
    const said = "The Flow's recordings could not be read, so the offline engine cannot run the Flow on them (Error).";
    // The engine said why on the run's own stream, as a failed offline row.
    expect(run.events.filter((event) => event.type === "offline")).toEqual([expect.objectContaining({ phase: "ended", scope: "after_draft", note: said })]);
    // Measured: the exploration's three decisions (the find, the processing declared, the completion) reached the model, and nothing more for the engine.
    expect(run.decisions).toHaveLength(3);
    expect(run.judgeCalls).toHaveLength(0);
    // The engine's failure is the run's: it ends without its result taken and with nothing to carry on, after the cause
    // was said, under the build's code; never as Core failing to run it.
    const offlineAt = run.events.findIndex((event) => event.type === "offline");
    const failedAt = run.events.findIndex((event) => event.type === "step" && event.stepId === "flow_bootstrap.offline_engine_failed" && event.state === "failed");
    expect(offlineAt).toBeGreaterThan(0);
    expect(failedAt).toBeGreaterThan(offlineAt);
    expect(run.events.some((event) => event.type === "step" && event.stepId === "fluxnode.run")).toBe(false);
    // It ends `failed`, never as a stop, and says its code and its cause (the engine's own note) in the result.
    expect(run.result).toMatchObject({ status: "failed", endingCode: "offline_engine_failed", endingCause: said, path: "explored", verdict: { label: "unverified" } });
    expect(run.result.resumeHandle).toBeUndefined();
    // Its result carries the attempt it ran, what that attempt spent, and the offline block whose note is the cause.
    expect(run.result.attemptId).toEqual(expect.any(String));
    expect(run.result.cost).toEqual({ calls: run.decisions.length, tokens: expect.any(Number), usd: expect.any(Number) });
    expect(run.result.cost.usd).toBeGreaterThan(0);
    expect(run.result.offline).toMatchObject({ ran: false, note: said, settings: { offlineEngine: { value: true }, recordings: { value: true } } });
    // The run's evidence reads that same attempt.
    const evidence = await lane.fluxNodes.evidence(ANA, run.result.runId);
    expect(evidence.ok && evidence.value.attempts.map((attempt) => attempt.attemptId)).toEqual([run.result.attemptId]);
    // The person reads the real cause, not the stage's "what the model wrote could not be used".
    const said2 = run.events.filter((event) => event.type === "activity" && event.status === "failed").map((event) => (event.type === "activity" ? event.title : ""));
    expect(said2).toContain("Build failed: the offline engine could not run the Flow on its recordings");
    expect(JSON.stringify(run.events)).not.toContain("what the model wrote could not be used");
  });

  it("carries on with a plain note naming the FluxNode's own options when they turn the engine off", async () => {
    const lane = await fluxNodeLane(cleanups);
    const spec = findLoansSpec({ hasCheck: false, outputs: undefined, options: { judge: "off", offlineEngine: false } });
    const run = await lane.run({ spec, inputs: { title: "Atlas" } }, { caller: ANA, taskProcessing: ATLAS, script: [findLoans("Atlas"), complete("Found the loans.")] });
    expect(run.result).toMatchObject({ status: "achieved", path: "explored" });
    const note = "The offline engine is turned off (set by fluxnode), so the Flow was not checked against its recordings.";
    expect(run.events.filter((event) => event.type === "offline")).toEqual([expect.objectContaining({ phase: "ended", scope: "after_draft", note })]);
    expect(run.result.offline).toMatchObject({ ran: false, note, settings: { offlineEngine: { value: false, setBy: "fluxnode" }, recordings: { value: true, setBy: "default" } } });
  });
});
