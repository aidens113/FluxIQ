import type { AutomationStudioAnswerFirstOfflineInput } from "./offline-input.ts";

/**
 * The attempt input's `offline` field (I-9), spread into the input `service.ts` builds. A field of
 * its own, so the input reads the same before and after the attempt's contract declares it (B10b
 * adds `offline?` to `AutomationStudioAnswerFirstAttemptInput`).
 */
export function automationStudioAnswerFirstOfflineField(offline: AutomationStudioAnswerFirstOfflineInput): { readonly offline: AutomationStudioAnswerFirstOfflineInput } {
  return { offline };
}
