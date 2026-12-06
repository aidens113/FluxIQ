// Splits a run's `overrides` into the contracts' two fields (`options` and `overrides`) by
// each setting's declared `carrier` in the registry (settings plan, E6), and refuses any
// setting a run may not set (such as access-only settings) before any request is built.

import type { FluxNodeIssue, FluxNodeOptions, FluxNodeOverrides } from "@fluxiq/contracts/fluxnode";
import { checkSettingsAtLayer, flattenSettingsValues, nestSettingsValues, settingLayersInWords, SETTINGS_REGISTRY, type SettingDefinition, type SettingsIssue } from "@fluxiq/contracts/settings";
import { SdkError } from "../errors/index.ts";

const BY_KEY: ReadonlyMap<string, SettingDefinition<unknown>> = new Map(SETTINGS_REGISTRY.map((definition) => [definition.key, definition]));
const RUN_LAYER_NAME = settingLayersInWords(["run"]);

function issuePointer(path: readonly (string | number)[]): string {
  return path.length === 0 ? "" : `/${path.map((segment) => String(segment).replaceAll("~", "~0").replaceAll("/", "~1")).join("/")}`;
}

function formatRunIssue(issue: SettingsIssue): string {
  const detail =
    issue.code === "settings.not_at_layer" && !issue.message.includes(RUN_LAYER_NAME)
      ? `${issue.message} ${RUN_LAYER_NAME[0]!.toUpperCase()}${RUN_LAYER_NAME.slice(1)} cannot set it.`
      : issue.message;
  return issue.path.length === 0 ? detail : `overrides.${issue.path.join(".")}: ${detail}`;
}

function readAtPath(root: Record<string, unknown>, path: readonly string[]): unknown {
  let cursor: unknown = root;
  for (const segment of path) {
    if (typeof cursor !== "object" || cursor === null) return undefined;
    cursor = (cursor as Record<string, unknown>)[segment];
  }
  return cursor;
}

/**
 * Splits `flat` into `options` and `overrides` by each registered key's `carrier`; a part with
 * no keys is absent. Any key a run may not set (access-only, server-only, workspace-only, or
 * client-only) is refused immediately with a plain-language `SdkError`. An unknown key goes to
 * `overrides`, where the contracts or engine refuse it by name.
 */
export function splitRunOverrides(flat: Record<string, unknown>): { options?: FluxNodeOptions; overrides?: FluxNodeOverrides } {
  const checked = checkSettingsAtLayer({ registry: SETTINGS_REGISTRY, layer: "run", values: flat });
  const refused = checked.issues.filter((issue) => issue.code === "settings.not_at_layer" || issue.code === "settings.record");
  if (refused.length > 0) {
    const where = refused.map(formatRunIssue).join("; ");
    const issues: FluxNodeIssue[] = refused.map((issue) => ({ path: issuePointer(issue.path), code: issue.code, message: issue.message }));
    throw new SdkError("invalid_inputs", `Run overrides are not valid: ${where}`, { issues });
  }
  const flattened = flattenSettingsValues(SETTINGS_REGISTRY, flat);
  const optionValues: Record<string, unknown> = {};
  const overrideValues: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(flattened.values)) {
    if (value === undefined) continue;
    const carrier = BY_KEY.get(key)?.carrier;
    if (carrier === "options") optionValues[key] = value;
    else if (carrier === "overrides") overrideValues[key] = value;
  }
  for (const path of [...flattened.unknown, ...flattened.notGroups]) {
    const value = readAtPath(flat, path);
    if (value !== undefined) overrideValues[path.join(".")] = value;
  }
  const out: { options?: FluxNodeOptions; overrides?: FluxNodeOverrides } = {};
  if (Object.keys(optionValues).length > 0) out.options = nestSettingsValues(optionValues) as FluxNodeOptions;
  if (Object.keys(overrideValues).length > 0) out.overrides = nestSettingsValues(overrideValues) as FluxNodeOverrides;
  return out;
}
