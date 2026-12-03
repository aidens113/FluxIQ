import type { JsonValue } from "../../../../core/index.ts";

/**
 * Where a value the step ran with is the control it acted on, held by the host
 * as what it found: the draft shows the short name the model wrote for it, an
 * id or `{"handle": <id>}`, and the step ran with an object in that place.
 * `itself` where the value is such a control, `within` where it holds one
 * below. Nothing for any other value, one the model was shown as it ran among
 * them.
 */
export function automationStudioFlowDraftHeldControl(shown: JsonValue | undefined, ran: JsonValue | undefined): "itself" | "within" | undefined {
  if (shown === undefined || ran === null || typeof ran !== "object") return undefined;
  if (Array.isArray(ran)) return Array.isArray(shown) && ran.some((item, index) => automationStudioFlowDraftHeldControl(shown[index], item) !== undefined) ? "within" : undefined;
  if (Object.hasOwn(ran, "$state")) return undefined;
  if (typeof shown === "string") return "itself";
  if (shown === null || typeof shown !== "object" || Array.isArray(shown)) return undefined;
  const keys = Object.keys(shown);
  if (keys.length === 1 && typeof shown.handle === "string" && shown.handle !== ran.handle) return "itself";
  return Object.keys(ran).some((key) => Object.hasOwn(shown, key) && automationStudioFlowDraftHeldControl(shown[key], ran[key]) !== undefined) ? "within" : undefined;
}
