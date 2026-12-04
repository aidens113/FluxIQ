import type { JsonValue } from "../../../../core/index.ts";

/**
 * Where a value the step ran with is the control it acted on, held by the host
 * as what it found: the draft shows what the model wrote for it, an id or
 * `{"handle": <id>}`, and the step ran with an object in that place. `itself`
 * where the value is such a control, `within` where it holds one below, and
 * `unshown` for an object the draft shows nothing of. Nothing for any other
 * value, one the model was shown as it ran among them.
 */
export function automationStudioFlowDraftHeldControl(shown: JsonValue | undefined, ran: JsonValue | undefined): "itself" | "within" | "unshown" | undefined {
  if (ran === undefined || ran === null || typeof ran !== "object") return undefined;
  if (shown === undefined) return holdsObject(ran) ? "unshown" : undefined;
  if (Array.isArray(ran)) {
    if (!Array.isArray(shown)) return ran.some(holdsObject) ? "itself" : undefined;
    return ran.some((item, index) => automationStudioFlowDraftHeldControl(shown[index], item) !== undefined) ? "within" : undefined;
  }
  if (Object.hasOwn(ran, "$state")) return undefined;
  if (shown === null || typeof shown !== "object" || Array.isArray(shown)) return "itself";
  const keys = Object.keys(shown);
  if (keys.length > 0 && !keys.some((key) => Object.hasOwn(ran, key))) return "itself";
  if (keys.length === 1 && typeof shown.handle === "string" && shown.handle !== ran.handle) return "itself";
  return Object.keys(ran).some((key) => Object.hasOwn(shown, key) && automationStudioFlowDraftHeldControl(shown[key], ran[key]) !== undefined) ? "within" : undefined;
}

/** Whether a value the step ran with is an object, or a list that holds one: a stored binding is neither. */
function holdsObject(ran: JsonValue): boolean {
  if (Array.isArray(ran)) return ran.some(holdsObject);
  return ran !== null && typeof ran === "object" && !Object.hasOwn(ran, "$state");
}
