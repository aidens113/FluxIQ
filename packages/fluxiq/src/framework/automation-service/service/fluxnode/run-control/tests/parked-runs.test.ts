// @fluxiq-test-group real-sql
// A run a person holds longer than its host allows parks (t1131 H-3), through the real service, a FluxNode's own control
// and a managed-host pool of one browser: its browser and its place go to the next run, what it did is kept, and resuming
// it carries the same attempt on to its result. The allowance is the host's: a run on a host that gives none keeps
// holding. A scripted model at a lending library, none of the Lab's scenarios: no live model, no browser, no money.
import type { FluxNodeRunRequest } from "@fluxiq/contracts/fluxnode";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ClientGatewayService } from "../../../../../../client-gateway/index.ts";
import { automationStudioActivityHub } from "../../../../../../runtime/activity/index.ts";
import { complete, RENEW_CARD, runNode } from "../../../answer-first/tests/fake-library.ts";
import { automationStudioTaskAttemptsInFlight } from "../../../answer-first/attempt-in-flight/index.ts";
import { FluxNodeHostPool } from "../../hosts/index.ts";
import { findLoans, findLoansSpec, fluxNodeLane, person, type FluxNodeLane } from "../../tests/library-lane.ts";
import { FLUXNODE_PARKED } from "../index.ts";
import { FLUXNODE_INTERRUPTED } from "../../run-store/index.ts";

vi.setConfig({ testTimeout: 180_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

const ANA = person("user.ana");
const BEN = person("user.ben");
const BY_TITLE = { process: { where: [{ field: "title", contains: { $input: "title", test: "Atlas" } }], columns: ["title", "due"] } };
const pressCard = (callId = "card") => runNode(callId, RENEW_CARD, {}, ["modify_existing"], { add: true });
/** A FluxNode that renews the card and lists the loans: an act that lasts, then a read. */
const cardThenLoans = () => findLoansSpec({ name: "library.card-and-loans", goal: "Renew my library card, and list my loans whose title has {title} in it.", scope: { acts: ["change"] }, hasCheck: false, outputs: undefined, options: { judge: "off" } });
const loans = () => findLoansSpec({ hasCheck: false, outputs: undefined, options: { judge: "off" } });

/** One managed browser, leased to one run at a time, as the pool's gateway reports it. */
function onePlace(heldAllowanceMs: number) {
  const bound = new Set<string>();
  const leaves: string[] = [];
  const gateway = {
    snapshot: () => ({ sessions: [{ sessionId: "isolated-one", managedHostId: "host-one", status: "ready", metadata: { domainId: "library" } }] }),
    onEvent: () => () => undefined,
    managedHosts: { bindRun: ({ runId }: { runId: string }) => {
      expect(bound.size).toBe(0);
      bound.add(runId);
      leaves.push(runId);
      return () => { bound.delete(runId); };
    } }
  } as unknown as ClientGatewayService;
  const pool = new FluxNodeHostPool({ gateway, domainId: "library", capacity: 1, heldAllowanceMs });
  cleanups.push(() => pool.close());
  return { pool, bound, leaves };
}

/** Resolves once a run says it is held for the person. */
function heldForPerson(): Promise<void> {
  return new Promise((resolve) => {
    const stop = automationStudioActivityHub.subscribe((event) => {
      if (event.phase !== "paused") return;
      stop();
      resolve();
    });
  });
}

/** Ana's run of a card and its loans: the card is renewed, and she takes the run over before it lists them. */
async function heldAfterTheCard(lane: FluxNodeLane) {
  const held = heldForPerson();
  let started: (runId: string) => void = () => undefined;
  const runId = new Promise<string>((resolve) => { started = resolve; });
  const takeOver = async () => {
    expect(await lane.fluxNodes.control(ANA, await runId, { action: "take_over" })).toMatchObject({ ok: true });
    return findLoans("Atlas");
  };
  const begun = await lane.begin({ spec: cardThenLoans(), inputs: { title: "Atlas" } }, { caller: ANA, taskProcessing: BY_TITLE, script: [pressCard(), takeOver, complete("Done.")] });
  started(begun.runId);
  await held;
  expect(lane.library.renewals).toEqual({ card: 1 });
  return begun;
}

describe("a held run's place on a host that others wait for", () => {
  it("t1131 H-3: the first run parks, the second gets its place and reaches its result, and the first then resumes to its own", async () => {
    const place = onePlace(3_000);
    const lane = await fluxNodeLane(cleanups, { hosts: place.pool });
    const first = await heldAfterTheCard(lane);
    expect(place.bound).toEqual(new Set([first.runId]));

    const second = await lane.run({ spec: loans(), inputs: { title: "Clock" } }, { taskProcessing: { process: { where: [{ field: "title", contains: { $input: "title", test: "Clock" } }], columns: ["title", "due"] } }, script: [findLoans("Clock"), complete("Found.")] });
    expect(second.result.status).toBe("achieved");
    expect(JSON.stringify(second.result.outputs)).toContain("Clockmaking");

    // The first waits for its person, told plainly, with a handle and everything it did. Nobody resumed or stopped it.
    const parked = (await first.finish()).result;
    expect(parked).toMatchObject({ status: "waiting_for_person", waitingReason: "person", waitingFor: FLUXNODE_PARKED, resumeHandle: expect.any(String), attemptId: expect.any(String) });
    expect(parked.waitingFor).not.toMatch(/\u2014|restart/u);
    expect(parked.cost.calls).toBe(2);
    expect(place.leaves).toEqual([first.runId, second.result.runId]);
    expect(place.bound.size).toBe(0);
    expect(automationStudioTaskAttemptsInFlight(lane.service)).toBe(0);
    const evidence = await lane.fluxNodes.evidence(ANA, first.runId);
    expect(evidence).toMatchObject({ ok: true, value: { attempts: [{ attemptId: parked.attemptId, status: "waiting_for_person" }] } });
    // The session it ran under is not left running beside the one the carry-on opens.
    const sessions = await lane.service.listRuntimeSessions(parked.projectId!);
    expect(sessions.filter((session) => session.status === "running" || session.status === "queued")).toEqual([]);

    // There is nothing left to hand back, and only its person resumes it.
    expect(await lane.fluxNodes.control(ANA, first.runId, { action: "hand_back" })).toMatchObject({ ok: false, refusal: { code: "run_ended", message: expect.stringContaining("Resume it") } });
    expect(await lane.fluxNodes.start(BEN, { resumeHandle: parked.resumeHandle! } as FluxNodeRunRequest)).toMatchObject({ ok: false, refusal: { code: "unknown_run" } });

    // Resumed, the same attempt goes on from what it did: the card it renewed is not pressed again, though the model asks.
    const resumed = await lane.run({ resumeHandle: parked.resumeHandle! } as FluxNodeRunRequest, { caller: ANA, taskProcessing: BY_TITLE, script: [pressCard("card-again"), findLoans("Atlas"), complete("Done.")] });
    expect(resumed.result).toMatchObject({ status: "achieved", attemptId: parked.attemptId });
    expect(JSON.stringify(resumed.result.outputs)).toContain("Atlas of Rivers");
    expect(lane.library.renewals).toEqual({ card: 1 });
    expect(place.leaves).toEqual([first.runId, second.result.runId, resumed.result.runId]);
    expect(place.bound.size).toBe(0);
  });

  it("t1131 H-3: a saved Flow held between its steps parks too, and its landed act is not pressed again", async () => {
    const place = onePlace(1_500);
    let takeOver: (() => Promise<void>) | undefined;
    const lane = await fluxNodeLane(cleanups, { hosts: place.pool, cardHold: async () => await takeOver?.() });
    const learned = await lane.run({ spec: cardThenLoans(), inputs: { title: "Atlas" } }, { caller: ANA, taskProcessing: BY_TITLE, script: [pressCard(), findLoans("Atlas"), complete("Done.")] });
    expect(learned.result.status).toBe("achieved");
    expect(lane.library.renewals).toEqual({ card: 1 });

    let started: (runId: string) => void = () => undefined;
    const runId = new Promise<string>((resolve) => { started = resolve; });
    // Taken over while the engine presses the card, the saved Flow holds at its next step, the read.
    takeOver = async () => {
      takeOver = undefined;
      expect(await lane.fluxNodes.control(ANA, await runId, { action: "take_over" })).toMatchObject({ ok: true });
    };
    const begun = await lane.begin({ name: "library.card-and-loans", inputs: { title: "Atlas" } }, { caller: ANA, script: [] });
    started(begun.runId);
    const parked = (await begun.finish()).result;
    expect(parked).toMatchObject({ status: "waiting_for_person", waitingFor: FLUXNODE_PARKED, resumeHandle: expect.any(String), cost: { calls: 0 } });
    expect(lane.library.renewals).toEqual({ card: 2 });
    expect(lane.engineFinds).toEqual([]);
    expect(place.bound.size).toBe(0);

    const resumed = await lane.run({ resumeHandle: parked.resumeHandle! } as FluxNodeRunRequest, { caller: ANA, taskProcessing: BY_TITLE, script: [pressCard("card-again"), findLoans("Atlas"), complete("Done.")] });
    expect(resumed.result).toMatchObject({ status: "achieved", attemptId: parked.attemptId });
    expect(lane.library.renewals).toEqual({ card: 2 });
  });

  it("t1131 H-3: a Stop, and a close, let a held run's place go at once, long before its allowance; a close leaves it to carry on", async () => {
    const place = onePlace(3_600_000);
    const lane = await fluxNodeLane(cleanups, { hosts: place.pool });
    const first = await heldAfterTheCard(lane);
    expect(await lane.fluxNodes.stop(ANA, first.runId, {})).toMatchObject({ ok: true, value: { state: "stopped" } });
    expect(place.bound.size).toBe(0);
    expect((await first.finish()).result).toMatchObject({ status: "stopped" });

    const held = heldForPerson();
    let started: (runId: string) => void = () => undefined;
    const runId = new Promise<string>((resolve) => { started = resolve; });
    const second = await lane.begin({ spec: loans(), inputs: { title: "Atlas" } }, { caller: ANA, script: [async () => {
      expect(await lane.fluxNodes.control(ANA, await runId, { action: "take_over" })).toMatchObject({ ok: true });
      return findLoans("Atlas");
    }] });
    started(second.runId);
    await held;
    await lane.fluxNodes.close?.();
    expect(place.bound.size).toBe(0);
    // A close is Core closing, not a Stop: the run waits to be carried on, with its handle and its attempt.
    expect((await second.finish()).result).toMatchObject({ status: "waiting_for_person", waitingFor: FLUXNODE_INTERRUPTED, resumeHandle: expect.any(String), attemptId: expect.any(String) });
  });

  it("t1131 H-3: a server that people share frees its place with no pool at all, and a local one keeps holding until handed back", async () => {
    const shared = await fluxNodeLane(cleanups, { heldRunAllowanceMs: 1_500 });
    const parked = (await (await heldAfterTheCard(shared)).finish()).result;
    expect(parked).toMatchObject({ status: "waiting_for_person", waitingFor: FLUXNODE_PARKED });
    expect(automationStudioTaskAttemptsInFlight(shared.service)).toBe(0);

    const local = await fluxNodeLane(cleanups);
    const held = await heldAfterTheCard(local);
    await new Promise((resolve) => setTimeout(resolve, 2_500));
    expect(automationStudioTaskAttemptsInFlight(local.service)).toBe(1);
    expect(await local.fluxNodes.control(ANA, held.runId, { action: "hand_back" })).toMatchObject({ ok: true });
    expect((await held.finish()).result.status).toBe("achieved");
    expect(local.library.renewals).toEqual({ card: 1 });
  });
});
