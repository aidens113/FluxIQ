// The supporting recordings as one request shows them.
//
// Their projection holds every step and method a recording has
// (`framework/automation-service/service/instruction-led/recordings.ts`). The packet shows them whole while they fit
// the model-view allowance together; past it each recording takes an even share of it, keeps its description and
// every other field, and shows the leading steps and methods that fit, with how many of each were left out.

import type { JsonObject, JsonValue } from "../../../core/index.ts";
import { MODEL_VIEW_ALLOWANCE_TOKENS, modelViewFirst, modelViewLeftOutSaid, modelViewTokens } from "../../model-presentation/index.ts";

/** The lists a long recording is shortened by, in the order they draw on its share. */
const LISTS = ["steps", "method"] as const;

export function automationStudioLlmSupplementaryRecordingsShown(recordings: readonly JsonObject[]): JsonObject[] {
  if (modelViewTokens(recordings) <= MODEL_VIEW_ALLOWANCE_TOKENS) return [...recordings];
  const share = MODEL_VIEW_ALLOWANCE_TOKENS / recordings.length;
  return recordings.map((recording) => {
    const shown: JsonObject = Object.fromEntries(Object.entries(recording).filter(([key]) => !LISTS.some((list) => list === key)));
    let left = share - modelViewTokens(shown);
    for (const list of LISTS) {
      const entries: JsonValue | undefined = recording[list];
      if (!Array.isArray(entries)) continue;
      const fit = modelViewFirst(entries, left);
      left -= modelViewTokens(fit.shown);
      shown[list] = fit.shown;
      if (!fit.leftOut) continue;
      shown[`${list}LeftOut`] = fit.leftOut;
      shown[`${list}LeftOutSaid`] = modelViewLeftOutSaid(fit.leftOut, list === "steps" ? "steps of this recording" : "methods of this recording");
    }
    return shown;
  });
}
