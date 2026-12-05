import { AUTOMATION_STUDIO_ACTION_CONSEQUENCE_PHRASES, isAutomationStudioActionConsequence } from "../../../../../runtime/action-permission-requests/index.ts";

/**
 * What a run says when the person refused what the task needs, in the person's own words for each kind of act
 * ("You did not allow FluxIQ to delete or remove something, so it did not do that."). Nothing where no class is named.
 * A refusal ends the run as a stop does, and without this line the only words a program reads are those of a stop.
 */
export function automationStudioAnswerFirstDeclinedWords(classes: readonly string[]): string | undefined {
  const phrases = [...new Set(classes.filter(isAutomationStudioActionConsequence))].map((each) => AUTOMATION_STUDIO_ACTION_CONSEQUENCE_PHRASES[each]);
  if (phrases.length === 0) return undefined;
  const named = phrases.length < 2 ? phrases.join("") : `${phrases.slice(0, -1).join(", ")} and ${phrases.at(-1)!}`;
  return `You did not allow FluxIQ to ${named}, so it did not do that.`;
}
