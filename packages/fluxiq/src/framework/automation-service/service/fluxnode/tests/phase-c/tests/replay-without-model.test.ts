// @fluxiq-test-group real-sql
// A saved Flow replays with no model configured (t1114 phase C, item 3), on the real service with a scripted model and
// the lending library (`../../library-lane.ts`): a FluxNode run that needs no model call (a saved Flow that still does
// the job, checked by the program's own check or with checking off) replays where Core has no model to resolve
// (`answer-first/setup/no-model.ts`). Only what needs a model waits for the person to set one up: a run with nothing
// saved, a replay whose judge must be asked, and the repair of a saved Flow that broke, which keeps what it did.
import { parseFluxNodeRunResult, type FluxNodeEventAnswer, type FluxNodeRunEvent } from "@fluxiq/contracts/fluxnode";
import { afterEach, describe, expect, it, vi } from "vitest";
import { complete } from "../../../../answer-first/tests/fake-library.ts";
import { findLoans, findLoansSpec, fluxNodeLane, person } from "../../library-lane.ts";

vi.setConfig({ testTimeout: 180_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

const ANA = person("user.ana");
const passing = (event: FluxNodeRunEvent): FluxNodeEventAnswer | undefined => (event.type === "check_needed" ? { type: "check_answer", eventId: event.eventId, pass: true } : undefined);
const ATLAS = { process: { where: [{ field: "title", contains: { $input: "title", test: "Atlas" } }], columns: ["title", "due"] } };

describe("a saved Flow with no model configured", () => {
  it("replays with zero model calls under the program's own check, and resolves no model for it", async () => {
    const noModel = { on: false };
    const lane = await fluxNodeLane(cleanups, { noModel });
    const explored = await lane.run({ spec: findLoansSpec(), inputs: { title: "Atlas" } }, { caller: ANA, taskProcessing: ATLAS, script: [findLoans({ $input: "title" }), complete("Found the loans.")], answers: passing });
    expect(explored.result).toMatchObject({ status: "achieved", path: "explored", verdict: { label: "confirmed", by: "check" } });

    noModel.on = true;
    const replayed = await lane.run({ name: "library.find-loans", inputs: { title: "Clock" } }, { caller: ANA, answers: passing });
    expect(parseFluxNodeRunResult(replayed.result).ok).toBe(true);
    expect(replayed.result).toMatchObject({ status: "achieved", path: "replayed", verdict: { label: "confirmed", by: "check" }, cost: { calls: 0, usd: 0 } });
    expect(replayed.result).not.toHaveProperty("waitingReason");
    expect(replayed.asked).toHaveLength(0);
    expect(replayed.result.outputs).toEqual({ loans: [{ title: "Clockmaking", due: expect.any(String) }] });
    // The saved step ran at the engine's door with the new input.
    expect(lane.engineFinds.at(-1)).toBe("Clock");
  });

  it("replays with checking turned off and zero model calls", async () => {
    const noModel = { on: false };
    const lane = await fluxNodeLane(cleanups, { noModel });
    const spec = findLoansSpec({ hasCheck: false, outputs: undefined, options: { judge: "off" } });
    const explored = await lane.run({ spec, inputs: { title: "Atlas" } }, { caller: ANA, taskProcessing: ATLAS, script: [findLoans({ $input: "title" }), complete("Found the loans.")] });
    expect(explored.result).toMatchObject({ status: "achieved", path: "explored" });

    noModel.on = true;
    const replayed = await lane.run({ name: "library.find-loans", inputs: { title: "Birds" } }, { caller: ANA });
    expect(replayed.result).toMatchObject({ status: "achieved", path: "replayed", cost: { calls: 0 } });
    expect(replayed.asked).toHaveLength(0);
  });

  it("waits for the person to set up a model where the replay's judge must be asked, before anything runs", async () => {
    const noModel = { on: false };
    const lane = await fluxNodeLane(cleanups, { noModel });
    // No check of its own and the judge always asked: a replay's result needs the judge, which is a model call.
    const spec = findLoansSpec({ hasCheck: false, outputs: undefined, options: { judge: "always" } });
    const explored = await lane.run({ spec, inputs: { title: "Atlas" } }, { caller: ANA, taskProcessing: ATLAS, script: [findLoans({ $input: "title" }), complete("Found the loans.")] });
    expect(explored.result).toMatchObject({ status: "achieved", path: "explored", verdict: { label: "confirmed", by: "judge" } });

    noModel.on = true;
    const findsBefore = lane.engineFinds.length;
    const waiting = await lane.run({ name: "library.find-loans", inputs: { title: "Birds" } }, { caller: ANA });
    expect(waiting.result).toMatchObject({ status: "waiting_for_person", waitingReason: "setup", cost: { calls: 0 } });
    expect(waiting.result.waitingFor).toMatch(/model/iu);
    expect(waiting.asked).toHaveLength(0);
    // Nothing of the saved Flow ran before the person was asked to set a model up.
    expect(lane.engineFinds.length).toBe(findsBefore);
  });

  it("keeps what the saved Flow did when it fails, and waits for the person to set up a model for the repair", async () => {
    const noModel = { on: false };
    const lane = await fluxNodeLane(cleanups, { noModel });
    await lane.run({ spec: findLoansSpec(), inputs: { title: "Atlas" } }, { caller: ANA, taskProcessing: ATLAS, script: [findLoans({ $input: "title" }), complete("Found the loans.")], answers: passing });

    noModel.on = true;
    const findsBefore = lane.engineFinds.length;
    lane.engine.over = () => ({ status: "failed", route: "failed", message: "No search box here", failure: { category: "target_not_found", code: "library.no_search", retryable: false } });
    const waiting = await lane.run({ name: "library.find-loans", inputs: { title: "Clock" } }, { caller: ANA, answers: passing });
    lane.engine.over = undefined;
    // The saved Flow ran and failed; a repair needs the model, so the run waits for the person instead of trying forever.
    expect(lane.engineFinds.length).toBeGreaterThan(findsBefore);
    expect(waiting.result).toMatchObject({ status: "waiting_for_person", waitingReason: "setup", cost: { calls: 0 } });
    expect(waiting.result.waitingFor).toMatch(/model/iu);
    expect(waiting.asked).toHaveLength(0);
  });

  it("waits for the person to set up a model where nothing is saved yet", async () => {
    const lane = await fluxNodeLane(cleanups, { noModel: { on: true } });
    const first = await lane.run({ spec: findLoansSpec(), inputs: { title: "Atlas" } }, { caller: ANA });
    expect(first.result).toMatchObject({ status: "waiting_for_person", waitingReason: "setup", cost: { calls: 0 } });
  });
});
