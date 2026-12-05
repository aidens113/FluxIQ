import { isDeepStrictEqual } from "node:util";
import type { JsonValue } from "../../../core/index.ts";
import { isAutomationNodeParameterStateBinding } from "../../../components/automation/index.ts";

/** As deep as the executor resolves a binding. */
const MOST_DEPTH = 16;

/**
 * Whether a state binding a node carries resolved to something other than the value it was recorded
 * with. A binding holds that value as its fallback, and resolution replaces it in place, so each
 * binding is compared with what stands at its own place in the resolved parameters. A binding
 * without a fallback records no value, so it says nothing about this.
 *
 * Whatever the build recorded about the step, such as what its act brought (`./recorded-effect.ts`),
 * was recorded with those values and is evidence only for them.
 */
export function automationStudioBoundValuesDiffer(authored: JsonValue | undefined, resolved: JsonValue | undefined, depth = 0): boolean {
  if (depth > MOST_DEPTH || authored === undefined || authored === null || typeof authored !== "object") return false;
  if (isAutomationNodeParameterStateBinding(authored)) {
    const { fallback } = authored.$state;
    return fallback !== undefined && !isDeepStrictEqual(resolved, fallback);
  }
  if (resolved === undefined || resolved === null || typeof resolved !== "object") return false;
  if (Array.isArray(authored)) return Array.isArray(resolved) && authored.some((item, index) => automationStudioBoundValuesDiffer(item, resolved[index], depth + 1));
  if (Array.isArray(resolved)) return false;
  return Object.entries(authored).some(([key, item]) => automationStudioBoundValuesDiffer(item, resolved[key], depth + 1));
}
