// The client settings a connection carries, checked once when it connects.

import { fluxIQClientSettingsSchema, type FluxIQClientSettings } from "@fluxiq/contracts/connection";
import { SdkError } from "../errors/index.ts";

/** `settings` when it is valid and says something, `undefined` when absent or empty. Invalid settings are an `SdkError`. */
export function checkedClientSettings(settings: unknown): FluxIQClientSettings | undefined {
  if (settings === undefined) return undefined;
  const parsed = fluxIQClientSettingsSchema.safeParse(settings);
  if (!parsed.success) {
    const where = parsed.error.issues.map((issue) => `${issue.path.join(".") || "(settings)"}: ${issue.message}`).join("; ");
    throw new SdkError("connection", `The settings are not valid: ${where}`, { hint: "Settings take recordings and offlineEngine, each true or false." });
  }
  const checked: FluxIQClientSettings = {};
  if (parsed.data.recordings !== undefined) checked.recordings = parsed.data.recordings;
  if (parsed.data.offlineEngine !== undefined) checked.offlineEngine = parsed.data.offlineEngine;
  return Object.keys(checked).length === 0 ? undefined : checked;
}
