// The chat's activity state with the followed FluxNode runs in it: their rows beside the client's own, and
// their status line while a run works or waits on the person. No DOM.

import type { ChatActivityState } from "../ports/index.ts";
import { fluxNodeDisplay } from "./display.ts";
import type { FluxNodeFollower } from "./follower.ts";

/** `state` as it is, or with `follower`'s rows added when it follows a run. */
export function withFollowedRuns(state: ChatActivityState, follower: FluxNodeFollower): ChatActivityState {
  const rows = follower.activities();
  const last = rows[rows.length - 1];
  if (last === undefined) return state;
  const display = fluxNodeDisplay(last);
  // A run settled and nothing of the client's own is on the line: the run's ending stays on it.
  const keepOwn = state.display !== null && display !== null && display.working === false && display.outcome !== "waiting" && state.display.working;
  return {
    ...state,
    current: keepOwn ? state.current : last,
    display: keepOwn ? state.display : display,
    recent: [...state.recent, ...rows],
    history: [...(state.history ?? state.recent), ...rows]
  };
}
