// The body of a start-run call: the request with the client settings (the connection's,
// then the run's own `context.clientSettings` over them, key by key) in
// `context.clientSettings`, checked against the contracts. A pipeline run takes no
// context, so the connection's settings do not go with it.

import type { FluxIQClientSettings } from "@fluxiq/contracts/connection";
import { parseFluxNodeRunRequest, type FluxNodeIssue, type FluxNodeRunRequest, type FluxNodeRunRequestInput } from "@fluxiq/contracts/fluxnode";
import { checkSettingsAtLayer, flattenSettingsValues, nestSettingsValues, settingLayersInWords, SETTINGS_REGISTRY, type SettingsIssue } from "@fluxiq/contracts/settings";
import { checkedClientSettings } from "../connection/index.ts";
import { SdkError } from "../errors/index.ts";

const ENTRY_MERGE_KEYS: ReadonlySet<string> = new Set(SETTINGS_REGISTRY.filter((definition) => definition.merge === "entries").map((definition) => definition.key));
const RUN_LAYER_NAME = settingLayersInWords(["run"]);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function issuePointer(path: readonly (string | number)[]): string {
  return path.length === 0 ? "" : `/${path.map((segment) => String(segment).replaceAll("~", "~0").replaceAll("/", "~1")).join("/")}`;
}

function formatRunFieldIssue(prefix: "options" | "overrides", issue: SettingsIssue): string {
  const detail =
    issue.code === "settings.not_at_layer" && !issue.message.includes(RUN_LAYER_NAME)
      ? `${issue.message} ${RUN_LAYER_NAME[0]!.toUpperCase()}${RUN_LAYER_NAME.slice(1)} cannot set it.`
      : issue.message;
  return issue.path.length === 0 ? detail : `${prefix}.${issue.path.join(".")}: ${detail}`;
}

function refuseDisallowedRunField(prefix: "options" | "overrides", values: unknown): void {
  if (values === undefined) return;
  const checked = checkSettingsAtLayer({ registry: SETTINGS_REGISTRY, layer: "run", values });
  const refused = checked.issues.filter((issue) => issue.code === "settings.not_at_layer" || issue.code === "settings.record");
  if (refused.length === 0) return;
  const where = refused.map((issue) => formatRunFieldIssue(prefix, issue)).join("; ");
  const issues: FluxNodeIssue[] = refused.map((issue) => ({ path: issuePointer(issue.path), code: issue.code, message: issue.message }));
  throw new SdkError("invalid_inputs", `Run ${prefix} are not valid: ${where}`, { issues });
}

function mergeClientSettings(base: FluxIQClientSettings | undefined, asked: unknown): FluxIQClientSettings | undefined {
  if (asked === undefined) return checkedClientSettings(base);
  const runOwn = checkedClientSettings(asked);
  const connectionOwn = checkedClientSettings(base);
  if (connectionOwn === undefined) return runOwn;
  if (runOwn === undefined) return connectionOwn;
  const flatBase = flattenSettingsValues(SETTINGS_REGISTRY, connectionOwn as Record<string, unknown>).values;
  const flatAsked = flattenSettingsValues(SETTINGS_REGISTRY, runOwn as Record<string, unknown>).values;
  const merged: Record<string, unknown> = { ...flatBase };
  for (const [key, value] of Object.entries(flatAsked)) {
    if (value === undefined) continue;
    if (ENTRY_MERGE_KEYS.has(key) && isPlainRecord(merged[key]) && isPlainRecord(value)) merged[key] = { ...merged[key], ...value };
    else merged[key] = value;
  }
  return checkedClientSettings(nestSettingsValues(merged));
}

/** The body that starts `request` on a connection holding `settings`. A request the contracts refuse is an `SdkError` before any call. */
export function startRunBody(request: FluxNodeRunRequestInput, settings: FluxIQClientSettings | undefined): FluxNodeRunRequest {
  if (request.resumeHandle === undefined) {
    refuseDisallowedRunField("options", request.options);
    refuseDisallowedRunField("overrides", request.overrides);
  }
  let body = request;
  if (request.pipeline === undefined) {
    const merged = mergeClientSettings(settings, request.context?.clientSettings);
    if (merged !== undefined) body = { ...request, context: { ...request.context, clientSettings: merged } };
  }
  const checked = parseFluxNodeRunRequest(body);
  if (!checked.ok) {
    const lines = checked.issues.map((issue) => `${issue.path === "" ? "(request)" : issue.path}: ${issue.message}`);
    throw new SdkError("invalid_inputs", `The run request is not valid:\n  ${lines.join("\n  ")}`, { issues: checked.issues });
  }
  return checked.value;
}
