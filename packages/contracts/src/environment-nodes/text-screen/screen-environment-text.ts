import type { EnvironmentHeldValues } from "./held-values-type.ts";
import { environmentTextHoldsValue } from "./holds-text.ts";
import { ENVIRONMENT_TEXT_WITHHELD_SENTENCE } from "./withheld-sentence.ts";

/**
 * The text as it is when it holds no held value. When it holds one, the whole text is replaced by the fixed sentence and
 * `code`, never edited in part, so what is left shows neither the value nor where in the text it stood.
 */
export function screenEnvironmentText(text: string, held: EnvironmentHeldValues, code: string): string {
  return environmentTextHoldsValue(text, held) ? `${ENVIRONMENT_TEXT_WITHHELD_SENTENCE} (${code})` : text;
}
