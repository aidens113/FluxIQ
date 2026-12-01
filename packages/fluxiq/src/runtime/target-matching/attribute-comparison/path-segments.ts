const PATTERNS = new Map<string, RegExp>();
const CLASS_SPECIALS = /[\\\]^[-]/gu;

/**
 * The pattern that splits a structural path into segments: whitespace and every
 * character of `separators` separate. Each character is taken literally.
 */
export function environmentNodePathSegmentPattern(separators: string): RegExp {
  let pattern = PATTERNS.get(separators);
  if (!pattern) {
    pattern = new RegExp(`[\\s${separators.replace(CLASS_SPECIALS, "\\$&")}]+`, "u");
    PATTERNS.set(separators, pattern);
  }
  return pattern;
}
