// Following a started run to its end. Every event is passed on as it comes; a moment that needs a person is
// answered through `askPerson` (without it the run goes on waiting and ends `waiting_for_person`, as it does
// for any client that does not answer). Resolves with the run's result.

import type { PanelFluxNodeClient } from "./panel-client";
import type { PanelPersonAnswer, PanelPersonNeeded, PanelRunEvent, PanelRunResult } from "./run-types";

export type FollowFlowRunOptions = {
  onEvent?(event: PanelRunEvent): void;
  askPerson?(event: PanelPersonNeeded): Promise<PanelPersonAnswer>;
  signal?: AbortSignal;
};

export async function followFlowRun(client: PanelFluxNodeClient, runId: string, options: FollowFlowRunOptions = {}): Promise<PanelRunResult> {
  for await (const event of client.follow(runId, 0, options.signal)) {
    options.onEvent?.(event);
    if (event.type === "person_needed" && options.askPerson) {
      const outcome = await options.askPerson(event);
      await client.answer(runId, { type: "person_answer", eventId: event.eventId, outcome });
    }
    if (event.type === "ended") return event.result;
  }
  throw new Error("The run's progress stopped before it ended. Open Previous Runs to see how it ended.");
}
