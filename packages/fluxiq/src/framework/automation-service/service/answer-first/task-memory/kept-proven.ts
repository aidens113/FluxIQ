import type { AutomationStudioAnswerFirstTaskMemory } from "./memory.ts";

/**
 * Whether the memory holds the Flow its latest attempt left as proven whole. Where those are the steps it keeps as its
 * best, the best's word is the decision (`./better-flow.ts`): a replay that pressed nothing proves nothing, and takes
 * no earlier proof away either. Any other steps are proven only by the attempt's own whole run.
 */
export function automationStudioAnswerFirstKeptProven(memory: Pick<AutomationStudioAnswerFirstTaskMemory, "best" | "latest">): boolean {
  const { best, latest } = memory;
  if (!latest) return false;
  return best?.stepsDigest === latest.stepsDigest ? best.provenWhole : latest.provenWhole;
}
