// Test support: a kiosk whose runs a Stop is pressed on part way (t1138), and what a stopped run must say. The Stop is the
// run's own person's (its result is resumable) or a program's (it is not). Every request the scripted model is sent is counted
// (`asked`), so the cost a stopped run reports is held against the calls it really made, at the price the lane gives each. A
// call the Stop cut off was made, so it counts; it is charged what its model said it cost where the answer came within the
// turn an ended call is given (t1131, `runtime/models/retry/call.ts`), as the scripted model's does, and nothing where none came.
import type { FluxNodeRunEvent } from "@fluxiq/contracts/fluxnode";
import { expect, vi } from "vitest";
import { automationStudioActivityHub } from "../../../../../../../runtime/activity/index.ts";
import { kioskLane, type KioskDecision, type KioskLane, type KioskRun } from "../../../../../../tests/kiosk-fluxnode-lane.ts";
import { TICKET_TRANSITIONS, ticketScreens } from "../../../../../../tests/kiosk-ticket-screens.ts";
import { automationStudioAnswerFirstAttemptStoreOf } from "../../../../answer-first/index.ts";
import { automationStudioAnswerFirstChatPermissionOf } from "../../../../answer-first/chat-permission/index.ts";
import { automationStudioFlowRecordingsOf } from "../../../../flow-recordings/index.ts";
import { FluxNodeRun } from "../../../fluxnode-run.ts";
import type { FluxNodeCaller } from "../../../index.ts";

const WORLD = { screens: ticketScreens(), on: TICKET_TRANSITIONS };
export const PERSON: FluxNodeCaller = { principal: "person", policy: "FluxNodeRunner", via: "panel_session", actorUserId: "kiosk.owner", actorSessionId: "session.kiosk.owner" };
export const SETUP_WORDS = /before anything was done or spent|Before I can start|Core could not run this FluxNode/u;
const DECISION = { tokens: 15, usd: 0.001 };
const JUDGE = { tokens: 220, usd: 0.0005 };

export type Given = { script?: readonly KioskDecision[]; judge?: readonly unknown[] };

export type Stopping = {
  lane: KioskLane;
  /** Presses Stop on the run going, once, and answers as the run hears it: what a test hooks to the point it is about. */
  press(): Promise<void>;
  pressed(): boolean;
  /** Runs `body` as the caller whose Stop it is, and everything it said to anybody. */
  run(body: unknown, given?: Given): Promise<KioskRun & { said: string[] }>;
};

/** A kiosk whose runs are `caller`'s, with a Stop to press part way. */
export async function stopping(cleanups: (() => Promise<void>)[], caller: FluxNodeCaller): Promise<Stopping> {
  const lane = await kioskLane(cleanups, WORLD);
  let runId: string | undefined;
  let pressed = false;
  const heard = vi.spyOn(FluxNodeRun.prototype, "stop");
  return {
    lane,
    pressed: () => pressed,
    press: async () => {
      if (pressed || runId === undefined) return;
      pressed = true;
      const before = heard.mock.calls.length;
      // It answers once the run has ended, which is after what it was pressed from.
      void lane.fluxNodes.stop(caller, runId, { reason: "Stopped by the test." });
      await vi.waitFor(() => expect(heard.mock.calls.length).toBeGreaterThan(before), { interval: 1 });
    },
    run: async (body, given = {}) => {
      const said: string[] = [];
      const off = automationStudioActivityHub.subscribe((event) => { said.push(JSON.stringify(event)); });
      pressed = false;
      try {
        const run = await lane.run(body, { ...given, caller, started: (id) => { runId = id; } });
        return { ...run, said };
      } finally {
        off();
      }
    }
  };
}

type Ports = Parameters<typeof automationStudioAnswerFirstAttemptStoreOf>[1] & Parameters<typeof automationStudioAnswerFirstChatPermissionOf>[1];
export const attemptPorts = (lane: KioskLane): Ports => {
  const service = lane.fluxiq.programs.automationStudio as unknown as { projectPaths: Ports["paths"]; flowPaths: Ports["flows"]; projects: Ports["projects"] };
  return { paths: service.projectPaths, flows: service.flowPaths, projects: service.projects };
};
export const attemptStoreOf = (lane: KioskLane) => automationStudioAnswerFirstAttemptStoreOf(lane.fluxiq.programs.automationStudio, attemptPorts(lane));

export const attemptOf = async (lane: KioskLane, run: KioskRun) => {
  return (await attemptStoreOf(lane).list(run.result.projectId!, run.result.flowId)).find((each) => each.attempt.attemptId === run.result.attemptId);
};

export const told = (run: KioskRun): string => JSON.stringify({ result: run.result, decided: run.decided, events: run.events.filter((event) => event.type === "step" || event.type === "offline") });
const rounded = (cost: { calls: number; tokens: number; usd: number }) => ({ ...cost, usd: Number(cost.usd.toFixed(6)) });

/** The run says it was stopped, under its attempt, with exactly the calls it made, and no word of a setup step or of Core failing. */
export function expectCost(run: KioskRun & { said: string[] }, status: string, cutOff = 0): void {
  expect(run.result, told(run)).toMatchObject({ status });
  const calls = run.asked.length;
  expect(calls).toBeGreaterThan(0);
  const judged = run.judgeCalls.length;
  const decided = calls - judged - cutOff;
  expect(rounded(run.result.cost), told(run)).toEqual({ calls, tokens: decided * DECISION.tokens + judged * JUDGE.tokens, usd: Number((decided * DECISION.usd + judged * JUDGE.usd).toFixed(6)) });
  expect(run.result.attemptId, told(run)).toBeDefined();
  expect(run.events.filter((event) => SETUP_WORDS.test(JSON.stringify(event)))).toEqual([]);
  expect(run.said.filter((line) => SETUP_WORDS.test(line))).toEqual([]);
}

export const offlineSaid = (events: readonly FluxNodeRunEvent[]) => events.filter((event) => event.type === "offline").map((event) => JSON.stringify(event));

/** Presses Stop as the offline engine reads the Flow's recordings after the draft: the engine meets the Stop at its first recording. */
export function stopAsEngineStarts(stop: Stopping): void {
  const recordings = automationStudioFlowRecordingsOf(stop.lane.fluxiq.programs.automationStudio);
  const list = recordings.list.bind(recordings);
  vi.spyOn(recordings, "list").mockImplementation(async (...given) => {
    const kept = await list(...given);
    await stop.press();
    return kept;
  });
}

/** Answers as `reply` does, with Stop pressed as it is asked. */
export function pressing(stop: Stopping, reply: KioskDecision): KioskDecision {
  return (asked) => {
    void stop.press();
    return typeof reply === "function" ? reply(asked) : reply;
  };
}
