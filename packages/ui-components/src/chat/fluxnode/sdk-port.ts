// The FluxNode run port over an SDK client: the one way this package reaches the FluxNode API. The client is
// typed here by what it is asked for, structurally like `@fluxiq/sdk/client`'s `FluxIQ`, so the package takes no
// SDK dependency and no fetch of its own: a client passes its connected SDK client in.
//
// The SDK throws on a refusal or a dropped call; a port never throws, so each call answers a failed `ChatResult`
// carrying the error's own sentence and, when it has one, its code. Where Core named what is wrong with an input
// (`issues`), the sentence says that too. Core's words name inputs and never hold a value that was given.

import { fluxNodeRefusalWords } from "./refusal-words.ts";
import type { ChatResult, FluxNodeRunEventView, FluxNodeRunPort, FluxNodeRunView } from "../ports/index.ts";

/** What the port asks of the SDK client (`FluxIQ`: `startRun`, `follow`, `answer`, `stop`, `control`, `getRun`). */
export type FluxNodeSdkClient = {
  startRun(request: { name?: string; resumeHandle?: string; addBudgetUsd?: number; secretInputs?: Record<string, unknown> }): Promise<{ runId: string; name: string }>;
  follow(runId: string, after?: number, signal?: AbortSignal): AsyncIterable<unknown>;
  answer(runId: string, answer: { type: "person_answer"; eventId: string; outcome: "done" | "declined"; note?: string }): Promise<unknown>;
  stop(runId: string, reason?: string): Promise<unknown>;
  control(runId: string, action: "take_over" | "hand_back"): Promise<unknown>;
  getRun(runId: string): Promise<unknown>;
};

function refused(error: unknown): { ok: false; sentence: string; code?: string } {
  const sentence = error instanceof Error && error.message.trim() !== "" ? fluxNodeRefusalWords(error.message, (error as { issues?: unknown }).issues) : "FluxIQ did not answer that. Try again.";
  const code = typeof (error as { code?: unknown } | null)?.code === "string" ? (error as { code: string }).code : undefined;
  return code === undefined ? { ok: false, sentence } : { ok: false, sentence, code };
}

async function answered<T>(call: () => Promise<T>): Promise<ChatResult<T>> {
  try {
    return { ok: true, value: await call() };
  } catch (error) {
    return refused(error);
  }
}

/** The port over `client`. The events it yields are the contract's, which the view types restate. */
export function fluxNodeRunPortOverSdk(client: FluxNodeSdkClient): FluxNodeRunPort {
  return {
    start: (request) => answered(async () => {
      const state = await client.startRun(request as Parameters<FluxNodeSdkClient["startRun"]>[0]);
      return { runId: state.runId, name: state.name };
    }),
    events: (runId, after) => client.follow(runId, after ?? 0) as AsyncIterable<FluxNodeRunEventView>,
    answer: (runId, eventId, answer, note) => answered(async () => {
      await client.answer(runId, { type: "person_answer", eventId, outcome: answer, ...(note === undefined ? {} : { note }) });
    }),
    stop: (runId) => answered(async () => {
      await client.stop(runId);
    }),
    control: (runId, action) => answered(async () => {
      await client.control(runId, action);
    }),
    read: (runId) => answered(async () => (await client.getRun(runId)) as FluxNodeRunView)
  };
}
