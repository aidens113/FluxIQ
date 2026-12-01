import type { EnvironmentModelLens } from "./lens.ts";

/**
 * True when text writes a record or an attribute map, in any encoding or
 * quoting: an `attributes` key in any case and quoting, or keys naming at least
 * two declared attributes, one of them an attribute the model is not shown. The
 * caller withholds such text whole.
 */
export function environmentTextHoldsRecordKeys(lens: EnvironmentModelLens, text: string): boolean {
  if (lens.recordKeyInText.test(text)) return true;
  let declared = 0;
  let hidden = false;
  for (const key of lens.declaredKeysInText) {
    if (!key.pattern.test(text)) continue;
    declared += 1;
    hidden ||= key.hidden;
    if (declared >= 2 && hidden) return true;
  }
  return false;
}
