// Which need an ask is, if any (I4).
//
// Read from the ask's markers, never its words: a person-only check is the choice drafted as one
// (`control.kind` `person_check`, with its Continue option), and a permission question is a
// `permission` ask. A hold ask (`../../parking/person-hold-ask.ts`) keeps the check's markers so
// everything else reads it as one, and is no need here: only the person holding the environment
// can end it. Every other ask -- the stuck-loop question, the model-key wait, choices and open
// questions -- is no need, and goes to the person untouched. Nothing raises a sign-in need yet.

import type { NeedKind } from "@fluxiq/contracts/fluxnode";
import type { AutomationStudioAsk } from "../../../interaction/index.ts";
import { AUTOMATION_STUDIO_PERSON_NEEDED_CONTROL_KIND, AUTOMATION_STUDIO_PERSON_NEEDED_DONE_OPTION, automationStudioAskIsPersonHold } from "../../../parking/index.ts";

export function automationStudioNeedKindOf(ask: Pick<AutomationStudioAsk, "askId" | "kind" | "control" | "options">): NeedKind | null {
  if (ask.kind === "permission") return "permission";
  if (ask.kind !== "choice" || ask.control?.kind !== AUTOMATION_STUDIO_PERSON_NEEDED_CONTROL_KIND) return null;
  if (!(ask.options ?? []).some((option) => option.id === AUTOMATION_STUDIO_PERSON_NEEDED_DONE_OPTION)) return null;
  return automationStudioAskIsPersonHold(ask) ? null : "person_check";
}
