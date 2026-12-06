// The client settings a connection carries, checked once when it connects (settings plan, E6).

import type { FluxIQClientSettings } from "@fluxiq/contracts/connection";
import type { FluxNodeIssue } from "@fluxiq/contracts/fluxnode";
import { checkSettingsAtLayer, nestSettingsValues, settingLayersInWords, SETTINGS_REGISTRY, type SettingsIssue } from "@fluxiq/contracts/settings";
import { SdkError } from "../errors/index.ts";

const CLIENT_LAYER_NAME = settingLayersInWords(["client"]);

function issuePointer(path: readonly (string | number)[]): string {
  return path.length === 0 ? "" : `/${path.map((segment) => String(segment).replaceAll("~", "~0").replaceAll("/", "~1")).join("/")}`;
}

function formatClientIssue(issue: SettingsIssue): string {
  const detail =
    issue.code === "settings.not_at_layer" && !issue.message.includes(CLIENT_LAYER_NAME)
      ? `${issue.message} ${CLIENT_LAYER_NAME[0]!.toUpperCase()}${CLIENT_LAYER_NAME.slice(1)} cannot set it.`
      : issue.message;
  return issue.path.length === 0 ? detail : `settings.${issue.path.join(".")}: ${detail}`;
}

/** `settings` when it is valid and says something, `undefined` when absent or empty. Invalid or access-only settings are an `SdkError`. */
export function checkedClientSettings(settings: unknown): FluxIQClientSettings | undefined {
  if (settings === undefined) return undefined;
  const checked = checkSettingsAtLayer({ registry: SETTINGS_REGISTRY, layer: "client", values: settings });
  if (checked.issues.length > 0) {
    const where = checked.issues.map(formatClientIssue).join("; ");
    const issues: FluxNodeIssue[] = checked.issues.map((issue) => ({ path: issuePointer(issue.path), code: issue.code, message: issue.message }));
    throw new SdkError("connection", `Client settings are not valid: ${where}`, {
      issues,
      hint: "Client settings accept behaviour settings in the registry's nested shape (such as retries, judge, budgetUsd, recordings, offlineEngine, deadlines, prompts)."
    });
  }
  return Object.keys(checked.values).length === 0 ? undefined : (nestSettingsValues(checked.values) as FluxIQClientSettings);
}
