// A clock that moves only when a run waits, for runs whose model fails: every wait is counted, none is slept, and a Stop
// comes at a simulated moment. A failing model is asked for ever by design, so a test that gives no end to it gives a
// moment to stop at.

import { automationStudioAnswerFirstAttemptPorts } from "../../../answer-first/index.ts";
import { AutomationStudioLlmModelPacing } from "../../../../../../runtime/models/retry/index.ts";
import { OWNER, type FluxNodeLane } from "../library-lane.ts";

export type SimulatedClock = {
  /** Every wait asked for, in order. */
  readonly waits: number[];
  now(): number;
  /** Notes that the model was asked, at the simulated moment it was. */
  asked(): void;
  readonly askedAt: number[];
  /** Runs `body` on `lane`, its waits taken by this clock and its model calls noted, stopping the run once `stopAtMs` has passed. */
  run(body: unknown, given: Parameters<FluxNodeLane["run"]>[1]): ReturnType<FluxNodeLane["run"]>;
};

export function simulatedClock(lane: FluxNodeLane, options: { stopAtMs?: number } = {}): SimulatedClock {
  const waits: number[] = [];
  const askedAt: number[] = [];
  let at = 0;
  let runId: string | undefined;
  const sleep = async (milliseconds: number, signal?: AbortSignal): Promise<void> => {
    waits.push(milliseconds);
    // A run that waits with nothing able to end the wait would hold Core open for ever.
    if (!signal) throw new Error("a wait for a failing model was given no signal to end it");
    at += milliseconds;
    await new Promise<void>((resolve) => { setImmediate(resolve); });
    if (options.stopAtMs === undefined || at < options.stopAtMs || signal.aborted || runId === undefined) return;
    const ended = new Promise<void>((resolve) => { signal.addEventListener("abort", () => resolve(), { once: true }); });
    // Not awaited: it answers once the run has ended, and the run is in this wait.
    void lane.fluxNodes.stop(OWNER, runId, {});
    await ended;
  };
  return {
    waits,
    askedAt,
    now: () => at,
    asked: () => { askedAt.push(at); },
    run: async (body, given) => {
      automationStudioAnswerFirstAttemptPorts(lane.service).sleep = sleep;
      return await AutomationStudioLlmModelPacing.within(new AutomationStudioLlmModelPacing({ sleep }), () => lane.run(body, {
        ...given,
        onStarted: async (state) => {
          runId = state.runId;
          await given?.onStarted?.(state);
        }
      }));
    }
  };
}
