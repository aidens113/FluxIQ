// What a process that follows a run answers (`FluxIQ.follow` with handlers): only what it has a handler for. A run is
// often started elsewhere (`startRun`, the chat, another client), so an event this process cannot answer is left for
// the one that can, never answered with a refusal here: a check with no node's check, a transform not registered, and
// a person-only moment with no `onPersonNeeded` all wait.

import type { FluxNodeEventAnswer, FluxNodeRunEvent } from "@fluxiq/contracts/fluxnode";
import { answerFor } from "./answer-event.ts";
import type { FollowOptions } from "./run-types.ts";

export function followAnswer(options: FollowOptions): (event: FluxNodeRunEvent) => Promise<FluxNodeEventAnswer | undefined> {
  return async (event) => {
    if (event.type === "check_needed" && options.node?.check === undefined) return undefined;
    if (event.type === "transform_needed" && options.transforms?.[event.callback] === undefined) return undefined;
    return await answerFor(event, options.node, options);
  };
}
