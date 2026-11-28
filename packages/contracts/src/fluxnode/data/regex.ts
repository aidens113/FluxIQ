import { z } from "zod";

/** RE2 matching flags only. Global behavior is the step's explicit first/all mode. */
export const dataRegexFlagsSchema = z.string().max(3).refine((flags) => {
  const seen = new Set<string>();
  for (const flag of flags) {
    if (!"ims".includes(flag) || seen.has(flag)) return false;
    seen.add(flag);
  }
  return true;
}, "Use each of i, m and s at most once.");

/** Offsets use UTF-16 code units. Missing captures are null, distinct from empty captures. */
export type DataRegexMatch = { text: string; start: number; end: number; groups: Array<string | null>; named: Record<string, string | null> };
export type DataRegexResult = { matched: boolean; matches: DataRegexMatch[] };
