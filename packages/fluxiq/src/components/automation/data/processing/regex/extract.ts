import type { DataRegexResult } from "@fluxiq/contracts/fluxnode";
import { compileRegexExtractor } from "./compile.ts";

/** RE2JS only: no native fallback, replacement callbacks, input caps or match caps. */
export function extractRegex(input: string, pattern: string, flags = "", mode: "first" | "all" = "first"): DataRegexResult {
  return compileRegexExtractor(pattern, flags, mode)(input);
}
