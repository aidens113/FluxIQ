// The page room of one delivery: the one model-view allowance, not a count of its own.
//
// A delivery used to carry 20,000 characters of page text and send the rest as parts, a
// number chosen for this file alone. A page now shows whole while it fits the allowance every
// model view is held to (`../../model-presentation/view-allowance.ts`, estimated tokens as
// UTF-8 bytes / 3); only past it does it collapse, and it says plainly how much it left out.
// A domain may declare its own (`./channel.ts`).

import { automationStudioLlmTokenBudgetBytes } from "../../models/limits/index.ts";
import { MODEL_VIEW_ALLOWANCE_TOKENS } from "../../model-presentation/index.ts";

/**
 * The allowance's UTF-8 room, for a consumer that still measures a page in characters (a character
 * is at least one byte, so a page that fits this in characters may exceed the allowance in
 * estimated tokens when its text is not ASCII). New code measures `modelViewTokens` instead.
 */
export const AUTOMATION_STUDIO_LLM_PAGE_BUDGET_CHARS: number = automationStudioLlmTokenBudgetBytes(MODEL_VIEW_ALLOWANCE_TOKENS);
