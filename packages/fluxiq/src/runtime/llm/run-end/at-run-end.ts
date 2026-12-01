import { automationStudioLlmRunFrames } from "./frames.ts";

/**
 * Asks for `end` to be called once when the run the current call belongs to
 * ends (`automationStudioLlmWithinRun`). `owner` and `key` name the request, so
 * asking again under the same pair in the same run changes nothing. Answers
 * `registered` the first time in a run, `held` when this run already holds the
 * pair, and `outside` when no run is open, in which case nothing will call it.
 */
export function automationStudioLlmAtRunEnd(owner: object, key: string, end: () => void): "registered" | "held" | "outside" {
  const frame = automationStudioLlmRunFrames.getStore();
  if (!frame || frame.ended) return "outside";
  let owned = frame.ends.get(owner);
  if (!owned) {
    owned = new Map();
    frame.ends.set(owner, owned);
  }
  if (owned.has(key)) return "held";
  owned.set(key, end);
  return "registered";
}
