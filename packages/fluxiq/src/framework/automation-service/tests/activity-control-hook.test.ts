// @fluxiq-test-group real-sql
// The bundle's hook, from registration to a run's own reading, through the real service and FluxNode runs: a sentence is said far
// below anything that knows a domain, so this is what proves the service puts the bound domain's reader in the run's scope, and only
// that domain's. The reading is taken where a saved Flow's engine press of "Renew card" runs (`engineSeen`,
// `../../../service/fluxnode/tests/library-lane.ts`), the place the old case read it ("seen in dispatch"), on each run of a FluxNode's
// saved Flow. The old case also read the title a run's step card started under; that wording is the activity layer's and is asserted
// in `runtime/automation-activity`, so here only that no run's cards carry another domain's words.
import type { ClientGatewayActivity } from "@fluxiq/contracts/client-gateway";
import type { FluxNodeSpecInput } from "@fluxiq/contracts/fluxnode";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { automationStudioActivityHub } from "../../../runtime/automation-activity/index.ts";
import { automationStudioDomainReadings, runWithAutomationStudioDomainReadings } from "../../../runtime/domain-readings/index.ts";
import type { AutomationStudioActivityControlReader } from "../nodes/index.ts";
import { complete, RENEW_CARD, runNode } from "../service/answer-first/tests/fake-library.ts";
import { fluxNodeHarness } from "../service/fluxnode/tests/harness/fluxnode-harness.ts";

vi.setConfig({ testTimeout: 180_000 });

const NAME = "library.renew-card";
const spec = (): FluxNodeSpecInput => ({
  name: NAME, runtime: "library", goal: "Renew my library card, noting {note}.", start: "library://account",
  inputs: { type: "object", properties: { note: { type: "string" } }, required: ["note"] },
  scope: { acts: ["change"] }, hasCheck: false, options: { judge: "off" }
});
const explore = { taskProcessing: null, script: [runNode("card", RENEW_CARD, {}, ["modify_existing"], { add: true }), complete("Renewed the card.")] };

let seen: ClientGatewayActivity[] = [];
let unsubscribe: () => void = () => undefined;
const cleanups: (() => Promise<void>)[] = [];
beforeEach(() => {
  seen = [];
  unsubscribe = automationStudioActivityHub.subscribe((event) => seen.push(event));
});
afterEach(async () => {
  unsubscribe();
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

const namedBy = (prefix: string): AutomationStudioActivityControlReader => (parameters) => ({ names: [`${prefix} ${String((parameters as { control?: { words?: unknown } } | undefined)?.control?.words)}`], kinds: [] });

type Prepared = { replay(): Promise<{ status: string }>; projectId: string; seen: string[] };

/** A service with one domain and one FluxNode whose Flow is saved, so a replay presses the card through the engine; `hold` is awaited inside that press. */
async function prepared(reader: AutomationStudioActivityControlReader | undefined, hold: () => Promise<void> = async () => undefined): Promise<Prepared> {
  let holding: () => Promise<void> = async () => undefined;
  const lane = await fluxNodeHarness(cleanups, { activityControlReader: reader, cardHold: () => holding() });
  const first = await (await lane.start({ spec: spec(), inputs: { note: "first" } }, explore)).end;
  expect(first.result.status).toBe("achieved");
  lane.engineSeen.length = 0;
  holding = hold;
  const projectId = first.result.projectId!;
  return { projectId, seen: lane.engineSeen, replay: async () => (await (await lane.start({ name: NAME, inputs: { note: "again" } })).end).result };
}

/** Every engine press of the card in this run's lane read the one reading, and there was at least one. */
const expectSeen = (readings: string[], expected: string): void => {
  expect(readings.length).toBeGreaterThan(0);
  expect([...new Set(readings)]).toEqual([expected]);
};

/** The titles a project's steps started under. */
const titlesOf = (projectId: string): string[] => seen.flatMap((event) => (event.subject.projectId === projectId && event.detail?.status === "started" ? [String(event.detail.title)] : []));

describe("the activity hook through the service", () => {
  it("reads the control by the bound domain's reader, on a run of the saved Flow", async () => {
    const one = await prepared(namedBy("the domain's"));
    expect((await one.replay()).status).toBe("achieved");
    expectSeen(one.seen, "the domain's seen in dispatch");
  });

  it("reads nothing for a domain whose bundle has none", async () => {
    const one = await prepared(undefined);
    expect((await one.replay()).status).toBe("achieved");
    expectSeen(one.seen, "none");
  });
});

// The question asked of this design: can one run ever read another run's or another domain's reader? Each case below is a way it could have.
describe("two runs in one process", () => {
  it("each read their own domain's reader, in flight at the same time", async () => {
    // Neither press answers until both are in flight, so the two runs truly overlap on one event loop.
    let arrive: () => void = () => undefined;
    const bothIn = new Promise<void>((resolve) => { arrive = resolve; });
    let arrived = 0;
    const hold = async (): Promise<void> => {
      arrived += 1;
      if (arrived === 2) arrive();
      await bothIn;
    };
    const first = await prepared(namedBy("first"), hold);
    const second = await prepared(namedBy("second"), hold);
    const [ranFirst, ranSecond] = await Promise.all([first.replay(), second.replay()]);
    expect([ranFirst.status, ranSecond.status]).toEqual(["achieved", "achieved"]);
    expect(arrived).toBeGreaterThanOrEqual(2);
    // Deep in each run's own press, after the overlap began.
    expectSeen(first.seen, "first seen in dispatch");
    expectSeen(second.seen, "second seen in dispatch");
    for (const title of titlesOf(first.projectId)) expect(title).not.toContain("second");
    for (const title of titlesOf(second.projectId)) expect(title).not.toContain("first");
  });

  it("do not leak into a run of a domain with no reader, in flight beside them", async () => {
    const reading = await prepared(namedBy("reading"));
    const none = await prepared(undefined);
    await Promise.all([reading.replay(), none.replay()]);
    expectSeen(reading.seen, "reading seen in dispatch");
    expectSeen(none.seen, "none");
    for (const title of titlesOf(none.projectId)) expect(title).not.toContain("reading");
  });

  it("do not leak into a run started from inside one: it reads its own domain's, or none", async () => {
    const own = await prepared(namedBy("own"));
    const none = await prepared(undefined);
    await runWithAutomationStudioDomainReadings({ activityControlReader: namedBy("the outer run's") }, async () => {
      await own.replay();
      await none.replay();
      // The outer work's own readings are as they were.
      expect(automationStudioDomainReadings()?.activityControlReader?.({ control: { words: "x" } })?.names[0]).toBe("the outer run's x");
    });
    expectSeen(own.seen, "own seen in dispatch");
    expectSeen(none.seen, "none");
  });
});
