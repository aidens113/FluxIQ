// The one answer a handler may give.
//
// A handler that got a person-only check past answers it the way a person pressing Continue would:
// the check's `person_done` option, as `handler:<id>`. That is the only answer built here, and the
// only one a handler's outcome ever becomes. Every other ask throws, so there is no code path from
// a handler to a grant, a refusal, another option or an open answer.

import type { AutomationStudioAsk } from "../../interaction/index.ts";
import { AUTOMATION_STUDIO_PERSON_NEEDED_DONE_OPTION, type AutomationStudioAskAnswer } from "../../parking/index.ts";
import { automationStudioNeedKindOf } from "./need/index.ts";

/** What every handler's actor id starts with: `handler:<registration id>`. */
export const AUTOMATION_STUDIO_NEED_HANDLER_ACTOR_PREFIX = "handler:";

export function automationStudioNeedHandlerAnswer(ask: AutomationStudioAsk, handlerId: string, answeredAt: number): AutomationStudioAskAnswer {
  if (automationStudioNeedKindOf(ask) !== "person_check") {
    throw new Error(`A handler may only settle a person-only check; ask ${ask.askId} is a ${ask.kind} question.`);
  }
  return { askId: ask.askId, answeredAt, kind: "choice", value: AUTOMATION_STUDIO_PERSON_NEEDED_DONE_OPTION, actorId: `${AUTOMATION_STUDIO_NEED_HANDLER_ACTOR_PREFIX}${handlerId}` };
}
