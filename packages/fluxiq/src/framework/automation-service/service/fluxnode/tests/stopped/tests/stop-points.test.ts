// @fluxiq-test-group real-sql
// A run stopped part way says what it did and what it cost, wherever the Stop finds it (t1138), on the made-up kiosk and
// its test client over Core's own client gateway.
import { afterEach, describe, expect, it, vi } from "vitest";
import { ClientGatewayTraceMemoryStore } from "../../../../../../../client-gateway/index.ts";
import { kioskSpec, KIOSK_OWNER } from "../../../../../../tests/kiosk-fluxnode-lane.ts";
import type { AutomationStudioFlowCandidateDraftStore } from "../../../../candidate-drafts/index.ts";
import { automationStudioAnswerFirstChatPermissionOf, type AutomationStudioAnswerFirstChatPermission } from "../../../../answer-first/chat-permission/index.ts";
import { judgedYes } from "../../../../answer-first/tests/fake-library.ts";
import { automationStudioFlowRecordingsOf, type AutomationStudioFlowRecording } from "../../../../flow-recordings/index.ts";
import { attemptPorts, attemptStoreOf, expectCost, PERSON, pressing, SETUP_WORDS, stopAsEngineStarts, stopping, told, type Given, type Stopping } from "./stopping-lane.ts";
import { BOUGHT, BUY_FERRY, done, NO_DATA, open, PAST, pay } from "./ticket-decisions.ts";

vi.setConfig({ testTimeout: 300_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

type Point = {
  at: string;
  /** Arms the Stop at its point, and what the run is asked. */
  arm(stop: Stopping): Promise<Given & { body?: unknown }>;
  status?: "achieved";
  /** Calls the Stop cut off before their model answered (none here: the scripted model answers at once, so each is charged). */
  cutOff?: number;
  /** It made no call, and this is the way it went. */
  noCalls?: "explored" | "replayed";
};

const run1 = { spec: kioskSpec() };
const POINTS: readonly Point[] = [
  { at: "once its attempt is open, before anything is asked of a model", noCalls: "explored", arm: async (stop) => {
    let open = false;
    const attempts = attemptStoreOf(stop.lane);
    const save = attempts.save.bind(attempts);
    vi.spyOn(attempts, "save").mockImplementation(async (...given) => {
      await save(...given);
      open = true;
    });
    const chats = automationStudioAnswerFirstChatPermissionOf(stop.lane.fluxiq.programs.automationStudio, attemptPorts(stop.lane));
    const held = chats.get.bind(chats);
    vi.spyOn(chats, "get").mockImplementation(async (...given) => {
      if (!open) return await held(...given);
      await stop.press();
      // What the Stop does to whatever is under way: it throws.
      const thrown = { granted: [], declined: [], declinedRequestId: null, unforeseen: [], get needs(): AutomationStudioAnswerFirstChatPermission["needs"] { throw new DOMException("Build stopped.", "AbortError"); } };
      return thrown;
    });
    return { script: PAST };
  } },
  { at: "as the model declares how its result is processed", arm: async (stop) => ({ script: [pressing(stop, NO_DATA), ...PAST] }) },
  { at: "in the middle of a round, as the model decides", arm: async (stop) => ({ script: [NO_DATA, open(), pressing(stop, pay("late")), ...PAST] }) },
  { at: "in the middle of a round, as the client acts", arm: async (stop) => {
    stop.lane.fluxiq.programs.clientGateway.onEvent((event) => { if (event.type === "client.action_result" && stop.lane.client.performed().length === 2) void stop.press(); });
    return { script: [NO_DATA, open(), pay(), ...PAST] };
  } },
  { at: "while the model runs the offline engine as a tool", arm: async (stop) => {
    stopAsEngineStarts(stop);
    return { script: [NO_DATA, open(), { kind: "tool_call", callId: "offline", toolId: "core.run_offline", input: {} }, ...PAST] };
  } },
  { at: "while the judge reads the result", arm: async (stop) => ({ script: [...BUY_FERRY, ...PAST], judge: [pressing(stop, (asked) => judgedYes(asked))] }) },
  { at: "while the offline engine is on a recording", arm: async (stop) => {
    // The copy the engine runs a recording from is kept under the recording's own id (`../../answer-first/offline-engine/check.ts`).
    const read = ClientGatewayTraceMemoryStore.prototype.readEventRange;
    vi.spyOn(ClientGatewayTraceMemoryStore.prototype, "readEventRange").mockImplementation(async function (this: ClientGatewayTraceMemoryStore, traceId, from, to) {
      const events = await read.call(this, traceId, from, to);
      if (stop.lane.client.performed().length === 3) await stop.press();
      return events;
    });
    return { script: [...BUY_FERRY, ...PAST] };
  } },
  { at: "while the saved Flow runs", noCalls: "replayed", arm: async (stop) => {
    await stop.run(run1, { script: BUY_FERRY });
    const performed = stop.lane.client.performed().length;
    // A replay calls no model, so what it says it cost is nothing, and that it was stopped.
    stop.lane.fluxiq.programs.clientGateway.onEvent((event) => { if (event.type === "client.action_result" && stop.lane.client.performed().length === performed + 1) void stop.press(); });
    return { body: { name: "kiosk.night-ferry" } };
  } },
  { at: "while its ending is being saved", status: "achieved", arm: async (stop) => {
    const { candidateDrafts } = stop.lane.fluxiq.programs.automationStudio as unknown as { candidateDrafts: AutomationStudioFlowCandidateDraftStore };
    const save = candidateDrafts.save.bind(candidateDrafts);
    vi.spyOn(candidateDrafts, "save").mockImplementation(async (...given) => {
      await stop.press();
      return await save(...given);
    });
    return { script: BUY_FERRY };
  } },
  { at: "while its recording is being kept", status: "achieved", arm: async (stop) => {
    const recordings = automationStudioFlowRecordingsOf(stop.lane.fluxiq.programs.automationStudio);
    const save = recordings.save.bind(recordings);
    vi.spyOn(recordings, "save").mockImplementation(async (...given) => {
      await stop.press();
      await save(...given);
    });
    return { script: BUY_FERRY };
  } }
];

describe("a run a person stops", () => {
  it.each(POINTS)("$at keeps its attempt and says what it cost", async ({ arm, status, cutOff, noCalls }) => {
    const stop = await stopping(cleanups, PERSON);
    const { body = run1, ...given } = await arm(stop);
    const run = await stop.run(body, given);
    expect(stop.pressed(), told(run)).toBe(true);
    if (noCalls) {
      // Its cost is none, and its attempt and its words are a stop's all the same.
      expect(run.asked).toEqual([]);
      expect(run.result, told(run)).toMatchObject({ status: "stopped", cost: { calls: 0, tokens: 0, usd: 0 }, attemptId: expect.any(String), path: noCalls });
      expect(run.events.filter((event) => SETUP_WORDS.test(JSON.stringify(event)))).toEqual([]);
      expect(run.said.filter((line) => SETUP_WORDS.test(line))).toEqual([]);
    } else expectCost(run, status ?? "stopped", cutOff);
    expect(run.result.resumeHandle === undefined, told(run)).toBe(status === "achieved");
  });

  it("while it gets ready says it was stopped, at no cost, and never that something went wrong", async () => {
    const stop = await stopping(cleanups, PERSON);
    const service = stop.lane.fluxiq.programs.automationStudio;
    const binding = service.getLlmExecutionBinding.bind(service);
    vi.spyOn(service, "getLlmExecutionBinding").mockImplementation(async (...given) => {
      await stop.press();
      const read = await binding(...given);
      service.buildCancellation.checkpoint();
      return read;
    });
    const run = await stop.run(run1, { script: BUY_FERRY });
    expect(stop.pressed()).toBe(true);
    expect(run.result, told(run)).toMatchObject({ status: "stopped", cost: { calls: 0, tokens: 0, usd: 0 } });
    expect(run.asked).toEqual([]);
    expect(run.result.resumeHandle).toBeDefined();
    expect(run.events.filter((event) => SETUP_WORDS.test(JSON.stringify(event)))).toEqual([]);
    expect(run.said.filter((line) => SETUP_WORDS.test(line))).toEqual([]);
  });

  it("while a carry-on gets ready leaves the attempt it was carrying on, with what that had cost", async () => {
    const stop = await stopping(cleanups, PERSON);
    const first = await stop.run(run1, { script: [NO_DATA, open(), pressing(stop, pay("late")), ...PAST] });
    expectCost(first, "stopped");
    const service = stop.lane.fluxiq.programs.automationStudio;
    const binding = service.getLlmExecutionBinding.bind(service);
    const getting = vi.spyOn(service, "getLlmExecutionBinding").mockImplementation(async (...given) => {
      await stop.press();
      const read = await binding(...given);
      service.buildCancellation.checkpoint();
      return read;
    });
    const again = await stop.run({ resumeHandle: first.result.resumeHandle }, { script: PAST });
    expect(again.result, told(again)).toMatchObject({ status: "stopped", attemptId: first.result.attemptId, cost: first.result.cost });
    expect(again.asked).toEqual([]);
    getting.mockRestore();
    const last = await stop.run({ resumeHandle: again.result.resumeHandle }, { script: [pay("2"), done("2"), BOUGHT] });
    expect(last.result, told(last)).toMatchObject({ status: "achieved", attemptId: first.result.attemptId });
    expect(stop.lane.client.performed()).toHaveLength(3);
  });
});

describe("a run whose attempt broke once it had made calls", () => {
  it("never says nothing had been done or spent, and is told as Core failing", async () => {
    const stop = await stopping(cleanups, KIOSK_OWNER);
    const recordings = automationStudioFlowRecordingsOf(stop.lane.fluxiq.programs.automationStudio);
    // Nothing the engine reads for, so nothing it answers: it breaks on it.
    const broken: readonly AutomationStudioFlowRecording[] = JSON.parse("[null]");
    vi.spyOn(recordings, "list").mockImplementation(async () => broken);
    const run = await stop.run(run1, { script: BUY_FERRY });
    expect(run.asked.length).toBeGreaterThan(0);
    expect(run.result, told(run)).toMatchObject({ status: "failed", endingCode: "run_failed" });
    expect(run.said.filter((line) => /before anything was done or spent/u.test(line))).toEqual([]);
  });
});
