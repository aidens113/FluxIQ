import type { JsonValue } from "../../../core/index.ts";

/** Only actual host-issued dispatch metadata can require source retention. */
export function automationStudioSourceCaptureRequired(effect: { type: string; payload?: JsonValue }): boolean {
  const payload = effect.payload;
  if (effect.type !== "policy.output.dispatch" || !payload || typeof payload !== "object" || Array.isArray(payload)) return false;
  const metadata = payload.metadata;
  return !!metadata && typeof metadata === "object" && !Array.isArray(metadata) && metadata.datasetCaptureRequired === true;
}
