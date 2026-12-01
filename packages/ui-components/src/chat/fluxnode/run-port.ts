// The runs port of a chat that follows FluxNode runs: a press for a run the follower holds goes to the
// FluxNode port, by the run's id; any other goes where it always went. The routing a client used to
// do itself (a build by its Flow, a run by its id) is for the client's own runs only.

import type { ChatResult, ChatRunPort } from "../ports/index.ts";
import type { FluxNodeFollower } from "./follower.ts";

const nothing = <T>(reply: ChatResult<void>, value: T): ChatResult<T> => (reply.ok ? { ok: true, value } : reply);

/** `base` with the runs `follower` holds taken over. */
export function routeRunPort(base: ChatRunPort, follower: Pick<FluxNodeFollower, "owns" | "stop" | "control">): ChatRunPort {
  return {
    async stop(target) {
      if (target.runId === undefined || !follower.owns(target.runId)) return base.stop(target);
      return nothing(await follower.stop(target.runId), { cancellationRequested: true });
    },
    async takeOver(target) {
      if (!follower.owns(target.runId)) return base.takeOver(target);
      return nothing(await follower.control(target.runId, "take_over"), undefined);
    },
    async handBack(target) {
      if (!follower.owns(target.runId)) return base.handBack(target);
      return nothing(await follower.control(target.runId, "hand_back"), undefined);
    },
    ...(base.openInstructions === undefined ? {} : { openInstructions: (runId: string) => base.openInstructions!(runId) })
  };
}
