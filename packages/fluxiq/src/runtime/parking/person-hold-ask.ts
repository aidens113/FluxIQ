// The person-needed ask a run raises while a person holds its environment (I-HOLD).
//
// A takeover is a person-needed moment like any other to everything that reads the ask: it keeps
// `control.kind` `person_check` with Continue and Stop, parks the run the same way and is answered
// the same way, so a surface and the Lab need nothing new for it. One thing differs, and only the
// handler chain reads it (`../handlers/`): nobody but the person holding the environment can end
// the hold, so no handler is ever offered it.
//
// **The marker is the ask's id**, never its words or its control's name, both of which a surface
// shows and is free to change. The id is a key the raiser always gives here and the thread keeps
// as given, so the marker survives the thread, a reload and a resume.

import type { AutomationStudioAsk, AutomationStudioAskDraft } from "../interaction/index.ts";
import { automationStudioPersonNeededAskDraft } from "./person-needed-ask.ts";

/** What every hold ask's id starts with, followed by the hold's own id. */
export const AUTOMATION_STUDIO_PERSON_HOLD_ASK_PREFIX = "person_hold:";

/** What the person is asked when the raiser has no words of its own. */
export const AUTOMATION_STUDIO_PERSON_HOLD_TEXT = "You have control. Hand it back to let FluxIQ continue.";

/**
 * The hold ask, as a raiser writes it: the person-needed draft under the hold's own id, with the
 * raiser's words. Continue resumes down `success`, Stop goes down `failed`, as for any check.
 */
export function automationStudioPersonHoldAskDraft(input: {
  /** The hold's id; the ask's id is the prefix followed by it. */
  holdId: string;
  /** What the person is asked, in the raiser's words. */
  text?: string | undefined;
  /** What is held, as the person would recognise it. */
  controlName?: string | null | undefined;
}): AutomationStudioAskDraft & { askId: string } {
  const draft = automationStudioPersonNeededAskDraft({ askId: `${AUTOMATION_STUDIO_PERSON_HOLD_ASK_PREFIX}${input.holdId}`, controlName: input.controlName });
  return { ...draft, askId: `${AUTOMATION_STUDIO_PERSON_HOLD_ASK_PREFIX}${input.holdId}`, text: input.text?.trim() ? input.text : AUTOMATION_STUDIO_PERSON_HOLD_TEXT };
}

/** True for an ask raised while a person holds the environment: the handler chain leaves it to the person. */
export function automationStudioAskIsPersonHold(ask: Pick<AutomationStudioAsk, "askId">): boolean {
  return ask.askId.startsWith(AUTOMATION_STUDIO_PERSON_HOLD_ASK_PREFIX);
}
