// @fluxiq-test-group real-sql
// The FluxNode service as the one door (t1114 I-2), on the real service with a scripted model and the lending
// library (`./library-lane.ts`): a person's run is theirs alone and paid by their key; a run that needs setting
// up first waits for the person in the setup step's words; a person's Stop is carried on with more budget, after
// Core restarts too; a run kept in its project reads back, lists and answers its idempotency key after a
// restart; a run that asks its one permission question at start asks it through the person sink; and a run's
// runtime is refused when nothing serves it, else goes to the engine with every call.
import { parseFluxNodeRunRequest, parseFluxNodeRunResult, type FluxNodeEventAnswer, type FluxNodeRunEvent, type FluxNodeRunRequest } from "@fluxiq/contracts/fluxnode";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AutomationStudioRuntimeBundles, type AutomationStudioRuntimeView } from "../../../../../runtime/automation-runtimes/index.ts";
import { ClientGatewayRuntimeTransport } from "../../../../../runtime/index.ts";
import type { AutomationStudioAnswerFirstCallerOptions } from "../../flow-bootstrap-commands/index.ts";
import { complete, RENEW_CARD, runNode } from "../../answer-first/tests/fake-library.ts";
import { findLoans, findLoansSpec, fluxNodeLane, OWNER, person } from "./library-lane.ts";

vi.setConfig({ testTimeout: 180_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

const ANA = person("user.ana");
/** A run request as the contract parses it. */
function requestOf(body: unknown): FluxNodeRunRequest {
  const parsed = parseFluxNodeRunRequest(body);
  if (!parsed.ok) throw new Error(`a bad request in the test: ${JSON.stringify(parsed.issues)}`);
  return parsed.value;
}
const BO = person("user.bo");
const passing = (event: FluxNodeRunEvent): FluxNodeEventAnswer | undefined => (event.type === "check_needed" ? { type: "check_answer", eventId: event.eventId, pass: true } : undefined);
/** What the model declares of its result as it reads, as a chat's reading would (`./library-lane.ts`). */
const ATLAS = { process: { where: [{ field: "title", contains: { $input: "title", test: "Atlas" } }], columns: ["title", "due"] } };
const renewSpec = { name: "library.renew-card", runtime: "library", goal: "Renew the card on my library account.", start: "library://account", scope: { acts: ["send"] }, hasCheck: false, options: { judge: "off" } };

describe("the FluxNode service is the one door", () => {
  it("a person's run is theirs alone: another person reads it as no run, and their own key pays for its model calls", async () => {
    const lane = await fluxNodeLane(cleanups);
    const run = await lane.run({ spec: findLoansSpec(), inputs: { title: "Atlas" } }, { caller: ANA, taskProcessing: ATLAS, script: [findLoans("Atlas"), complete("Found the loans.")], answers: passing });
    expect(run.result).toMatchObject({ status: "achieved", projectId: expect.any(String), attemptId: expect.stringMatching(/^attempt\./u) });
    expect(lane.payers.length).toBeGreaterThan(0);
    expect(lane.payers.every((payer) => JSON.stringify(payer) === JSON.stringify({ actorUserId: "user.ana", actorSessionId: "session.user.ana" }))).toBe(true);
    const { runId } = run.result;
    const nodes = lane.fluxNodes;
    const none = { ok: false, refusal: { code: "unknown_run" } };
    expect(await nodes.get(BO, runId)).toMatchObject(none);
    expect(await nodes.events(BO, runId, 0, new AbortController().signal)).toMatchObject(none);
    expect(await nodes.answer(BO, runId, { type: "check_answer", eventId: "x", pass: true })).toMatchObject(none);
    expect(await nodes.stop(BO, runId, {})).toMatchObject(none);
    expect(await nodes.control(BO, runId, { action: "take_over" })).toMatchObject(none);
    expect(await nodes.start(BO, { resumeHandle: `resume.${runId}` })).toMatchObject(none);
    expect(await nodes.list(BO, { limit: 20 })).toEqual({ ok: true, value: { runs: [] } });
    expect(await nodes.list(ANA, { limit: 20 })).toMatchObject({ ok: true, value: { runs: [{ runId }] } });
    expect(await nodes.list(OWNER, { limit: 20 })).toMatchObject({ ok: true, value: { runs: [{ runId }] } });
    expect(await nodes.get(ANA, runId)).toMatchObject({ ok: true, value: { runId, state: "achieved" } });
    expect(await nodes.control(ANA, runId, { action: "take_over" })).toMatchObject({ ok: false, refusal: { code: "run_ended" } });
  });

  it("a run that needs setting up first waits for the person in the setup step's words, and goes on once it is set up", async () => {
    const noModel = { on: true };
    const lane = await fluxNodeLane(cleanups, { noModel });
    const first = await lane.run({ spec: findLoansSpec(), inputs: { title: "Atlas" } }, { caller: ANA });
    expect(parseFluxNodeRunResult(first.result).ok).toBe(true);
    expect(first.result).toMatchObject({ status: "waiting_for_person", waitingReason: "setup", cost: { calls: 0 }, resumeHandle: `resume.${first.result.runId}` });
    expect(first.result.waitingFor).toMatch(/model/iu);
    noModel.on = false;
    const again = await lane.run({ resumeHandle: first.result.resumeHandle }, { caller: ANA, taskProcessing: ATLAS, script: [findLoans("Atlas"), complete("Found the loans.")], answers: passing });
    expect(again.result).toMatchObject({ status: "achieved", verdict: { label: "confirmed", by: "check" } });
  });

  it("a person's Stop is carried on with more budget, after Core restarts, from the run's record", async () => {
    const lane = await fluxNodeLane(cleanups);
    let runId = "";
    let stopping: Promise<unknown> | undefined;
    const stopped = await lane.run({ spec: findLoansSpec(), inputs: { title: "Atlas" }, idempotencyKey: "ana.find-atlas" }, {
      caller: ANA, taskProcessing: ATLAS, onStarted: (state) => { runId = state.runId; },
      script: [findLoans("Atlas"), () => {
        stopping = lane.fluxNodes.stop(ANA, runId, { reason: "I need to check something." });
        return findLoans("Atlas", "find.again");
      }],
      answers: passing
    });
    await stopping;
    expect(stopped.result).toMatchObject({ status: "stopped", resumeHandle: `resume.${runId}` });
    expect(parseFluxNodeRunResult(stopped.result).ok).toBe(true);
    const told = stopped.events;

    await lane.fluxNodes.close?.();
    const nodes = await lane.restartCore();
    // Read back as it ended, its events as told, listed, and its key answering with it, from the record alone.
    expect(await nodes.get(ANA, runId)).toMatchObject({ ok: true, value: { runId, state: "stopped", result: { resumeHandle: `resume.${runId}` } } });
    expect(await nodes.get(BO, runId)).toMatchObject({ ok: false, refusal: { code: "unknown_run" } });
    const stream = await nodes.events(ANA, runId, 0, new AbortController().signal);
    if (!stream.ok) throw new Error("no events");
    const back: FluxNodeRunEvent[] = [];
    for await (const event of stream.value) back.push(event);
    expect(back).toEqual(told);
    expect(await nodes.list(ANA, { limit: 5 })).toMatchObject({ ok: true, value: { runs: [{ runId, state: "stopped" }] } });
    const repeated = await nodes.start(ANA, requestOf({ spec: findLoansSpec(), inputs: { title: "Atlas" }, idempotencyKey: "ana.find-atlas" }));
    expect(repeated).toMatchObject({ ok: true, value: { runId } });
    expect(await nodes.start(ANA, requestOf({ spec: findLoansSpec(), inputs: { title: "Birds" }, idempotencyKey: "ana.find-atlas" }))).toMatchObject({ ok: false, refusal: { code: "idempotency_conflict" } });

    const carried = await lane.run({ resumeHandle: `resume.${runId}`, addBudgetUsd: 2 }, { caller: ANA, taskProcessing: ATLAS, script: [findLoans("Atlas"), complete("Found the loans.")], answers: passing });
    expect(carried.result).toMatchObject({ status: "achieved" });
    expect(carried.events.find((event) => event.type === "cost")).toMatchObject({ budgetUsd: 2.25 });
  });

  it("a run that asks its one question at start asks the person through its events, keeps its site limit, and an allow lets the act land", async () => {
    const lane = await fluxNodeLane(cleanups);
    const asked: FluxNodeRunEvent[] = [];
    const seen: string[] = [];
    const spec = { ...renewSpec, scope: { sites: ["library.example"], acts: ["send"] } };
    const run = await lane.run({ spec, context: { confirmActs: "at_start" } }, {
      caller: ANA, taskProcessing: null,
      script: [runNode("away", RENEW_CARD, { link: "https://elsewhere.example/renew" }, [], { add: true }), (request) => {
        seen.push(JSON.stringify(request.context.evidenceLoop?.evidence ?? null));
        return runNode("card", RENEW_CARD, {}, ["send_or_publish"], { add: true });
      }, complete("Renewed the card.")],
      answers: (event) => {
        if (event.type !== "person_needed") return undefined;
        asked.push(event);
        return { type: "person_answer", eventId: event.eventId, outcome: "done" };
      }
    });
    expect(asked).toEqual([expect.objectContaining({ need: "confirm" })]);
    expect(seen[0]).toContain("outside the sites this task may use");
    expect(lane.library.renewals).toEqual({ card: 1 });
    expect(run.result).toMatchObject({ status: "achieved" });
  });

  it("without asking at start, the spec's scope is the standing grant and nothing is asked", async () => {
    const lane = await fluxNodeLane(cleanups);
    const run = await lane.run({ spec: renewSpec }, { caller: ANA, taskProcessing: null, script: [runNode("card", RENEW_CARD, {}, ["send_or_publish"], { add: true }), complete("Renewed the card.")] });
    expect(run.events.some((event) => event.type === "person_needed")).toBe(false);
    expect(lane.library.renewals).toEqual({ card: 1 });
    expect(run.result).toMatchObject({ status: "achieved" });
  });
});

describe("the one door, wave 3", () => {
  it("reports the offline engine and its settings, each with the level that set it", async () => {
    const lane = await fluxNodeLane(cleanups);
    const run = await lane.run({ spec: findLoansSpec(), inputs: { title: "Atlas" }, options: { offlineEngine: false }, context: { clientSettings: { recordings: false } } }, { caller: ANA, taskProcessing: ATLAS, script: [findLoans("Atlas"), complete("Found the loans.")], answers: passing });
    expect(parseFluxNodeRunResult(run.result).ok).toBe(true);
    expect(run.result.offline).toMatchObject({ ran: false, settings: { recordings: { value: false, setBy: "client" }, offlineEngine: { value: false, setBy: "run" } }, note: expect.stringMatching(/turned off/u) });
  });

  it("acts only in the person's own clients, and in exactly the one the run names", async () => {
    const lane = await fluxNodeLane(cleanups);
    const frames = vi.spyOn(ClientGatewayRuntimeTransport, "actingFor");
    await lane.run({ spec: findLoansSpec(), inputs: { title: "Atlas" }, context: { clientSessionId: "gateway-session.ana" } }, { caller: ANA, taskProcessing: ATLAS, script: [findLoans("Atlas"), complete("Found the loans.")], answers: passing });
    await lane.run({ name: "library.find-loans", inputs: { title: "Birds" } }, { caller: BO, answers: passing });
    await lane.run({ name: "library.find-loans", inputs: { title: "Clock" } }, { answers: passing });
    expect(frames.mock.calls.map(([acting]) => acting)).toEqual([{ sessionId: "gateway-session.ana", operatorUserId: "user.ana" }, { operatorUserId: "user.bo" }]);
    frames.mockRestore();
  });

  it("a fresh engine's first reads make no project", async () => {
    const lane = await fluxNodeLane(cleanups);
    expect(await lane.fluxNodes.get(OWNER, "fnr-0000000000000000")).toMatchObject({ ok: false, refusal: { code: "unknown_run" } });
    expect(await lane.fluxNodes.list(ANA, { limit: 5 })).toEqual({ ok: true, value: { runs: [] } });
    expect((await lane.service.listProjects("library")).projects).toEqual([]);
  });
});

describe("a FluxNode's runtime", () => {
  it("is refused before anything is made when nothing here serves it", async () => {
    const lane = await fluxNodeLane(cleanups, { runtimes: { forRuntime: () => undefined } });
    expect(await lane.fluxNodes.start(OWNER, requestOf({ spec: findLoansSpec(), inputs: { title: "Atlas" } }))).toMatchObject({ ok: false, refusal: { code: "invalid_request", message: "No environment here serves the runtime \"library\"." } });
    expect(await lane.fluxNodes.list(OWNER, { limit: 5 })).toEqual({ ok: true, value: { runs: [] } });
  });

  it("goes to the engine as the call's runtime when the registry serves it, a resume's call included", async () => {
    const view = { runtime: "library", domainId: "library" } as AutomationStudioRuntimeView;
    const lane = await fluxNodeLane(cleanups, { runtimes: { forRuntime: (runtime) => (runtime === "library" ? view : undefined) } });
    const passed: unknown[] = [];
    const engine = lane.service.generateFlowBootstrapAdaptation.bind(lane.service);
    // The view here is a marker; the bound environment serves the call, so only what reached the engine is checked
    // (the engine's own use of a view is `../../runtime-selection/`'s to prove).
    lane.service.generateFlowBootstrapAdaptation = (async (input: Parameters<typeof engine>[0], options?: AutomationStudioAnswerFirstCallerOptions) => {
      passed.push(options?.runtime);
      const { runtime: _runtime, ...rest } = options ?? {};
      return await engine(input, rest);
    }) as typeof lane.service.generateFlowBootstrapAdaptation;
    let runId = "";
    let stopping: Promise<unknown> | undefined;
    const stopped = await lane.run({ spec: findLoansSpec(), inputs: { title: "Atlas" } }, {
      caller: { principal: "person", policy: "FluxNodeRunner", via: "panel_session", actorUserId: "user.ana", actorSessionId: "session.ana" },
      onStarted: (state) => { runId = state.runId; },
      script: [findLoans("Atlas"), () => {
        stopping = lane.fluxNodes.stop({ principal: "person", policy: "FluxNodeRunner", via: "panel_session", actorUserId: "user.ana", actorSessionId: "session.ana" }, runId, {});
        return findLoans("Atlas", "find.again");
      }],
      answers: passing
    });
    await stopping;
    expect(stopped.result.status).toBe("stopped");
    await lane.run({ resumeHandle: stopped.result.resumeHandle }, { caller: { principal: "person", policy: "FluxNodeRunner", via: "panel_session", actorUserId: "user.ana", actorSessionId: "session.ana" }, script: [findLoans("Atlas"), complete("Found.")], answers: passing });
    expect(passed.length).toBeGreaterThanOrEqual(2);
    expect(passed.every((each) => each === view)).toBe(true);
  });

  it("is refused before anything is made when its environment does not let its scope run there", async () => {
    const view = { runtime: "library", domainId: "library" } as AutomationStudioRuntimeView;
    const lane = await fluxNodeLane(cleanups, { runtimes: { forRuntime: () => view }, environmentScope: { environmentOf: () => ({ scope: { start: () => true } }), allows: () => false } });
    expect(await lane.fluxNodes.start(ANA, requestOf({ spec: findLoansSpec(), inputs: { title: "Atlas" } }))).toMatchObject({ ok: false, refusal: { code: "invalid_request", message: "The environment for \"library\" does not let this FluxNode's scope run there." } });
    expect(await lane.fluxNodes.list(OWNER, { limit: 5 })).toEqual({ ok: true, value: { runs: [] } });
  });

  it("with nothing registered for it, runs in the bound environment as before, with no view passed", async () => {
    const lane = await fluxNodeLane(cleanups, { runtimes: new AutomationStudioRuntimeBundles() });
    const run = await lane.run({ spec: findLoansSpec(), inputs: { title: "Atlas" } }, { taskProcessing: ATLAS, script: [findLoans("Atlas"), complete("Found the loans.")], answers: passing });
    expect(run.result).toMatchObject({ status: "achieved" });
  });
});
