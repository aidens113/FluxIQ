import type { AutomationStudioRecordJsonFormatting } from "./formatting.ts";
import { automationStudioRecordJsonWalker } from "./walk.ts";

/** Iterative JSON encoding, optionally with canonical key order; no recursive whole-value copying. */
export function* automationStudioRecordJsonFragments(value: unknown, canonical = false, formatting: AutomationStudioRecordJsonFormatting = {}): Generator<string> {
  const walker = automationStudioRecordJsonWalker(value, { canonical, formatting });
  for (let fragment = walker.next(); fragment !== undefined; fragment = walker.next()) yield fragment;
}
