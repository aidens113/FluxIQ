// The one check of values where they enter a layer (settings plan, "Validation where each value
// enters"): the self-host file at start, the panel on save, a client's settings. A key the layer
// may not set is refused by name, never silently dropped, and every problem is reported at once.

import { z } from "zod";
import { fluxNodeOverridesSchema } from "../fluxnode/overrides/index.ts";
import type { SettingDefinition, SettingLayer, SettingScope, SettingsRegistry } from "./definition.ts";
import { flattenSettingsValues } from "./flatten.ts";
import type { SettingsIssue } from "./issue.ts";
import { settingLayersInWords } from "./layers-in-words.ts";
import { nearestSettingKey } from "./nearest-key.ts";
import { nestSettingsValues } from "./nest.ts";

/** The values that passed, flat by key, and every issue. The caller decides whether one issue refuses all. */
export type SettingsLayerCheck = { values: Record<string, unknown>; issues: SettingsIssue[] };

/**
 * Checks `values`, written in the nested shape, as the values of `layer` (and of `scope` inside
 * it, for a person's, a Flow's or a task's own). A value `undefined` says nothing and is left out.
 * Override text (`prompts`, `tools`, `judgeCriteria`) also gets the overrides' named refusals
 * (locked and append-only sections, safety words) and their total length bound, at every layer.
 */
export function checkSettingsAtLayer(input: { registry: SettingsRegistry; layer: Exclude<SettingLayer, "default">; values: unknown; scope?: SettingScope | undefined }): SettingsLayerCheck {
  const issues: SettingsIssue[] = [];
  const values: Record<string, unknown> = {};
  if (typeof input.values !== "object" || input.values === null || Array.isArray(input.values)) {
    return { values, issues: [{ path: [], code: "settings.invalid", message: "Settings are an object of setting names and their values." }] };
  }
  const byKey = new Map(input.registry.map((definition) => [definition.key, definition]));
  const flat = flattenSettingsValues(input.registry, input.values as Record<string, unknown>);
  for (const path of flat.unknown) {
    const near = nearestSettingKey(path.join("."), byKey.keys());
    issues.push({ path, code: "settings.unknown", message: near === undefined ? "is not a setting." : `is not a setting. Did you mean ${near}?` });
  }
  for (const path of flat.notGroups) issues.push({ path, code: "settings.invalid", message: "is a group of settings, written as an object." });
  for (const [key, value] of Object.entries(flat.values)) {
    if (value === undefined) continue;
    const definition = byKey.get(key) as SettingDefinition<unknown>;
    const refusal = refusalAtLayer(definition, input.layer, input.scope);
    if (refusal !== undefined) {
      issues.push(refusal);
      continue;
    }
    const parsed = definition.schema.safeParse(value);
    if (parsed.success) values[key] = parsed.data;
    else for (const issue of parsed.error.issues) issues.push({ path: [...key.split("."), ...issue.path], code: "settings.invalid", message: issue.message });
  }
  refuseOverrideText(byKey, values, issues);
  return { values, issues };
}

function refusalAtLayer(definition: SettingDefinition<unknown>, layer: SettingLayer, scope: SettingScope | undefined): SettingsIssue | undefined {
  const path = definition.key.split(".");
  if (definition.record !== undefined) return { path, code: "settings.record", message: `is kept as ${definition.record}, never as a value.` };
  if (!definition.layers.includes(layer)) {
    const allowed = settingLayersInWords(definition.layers);
    const here = settingLayersInWords([layer]);
    if (definition.kind === "access") return { path, code: "settings.not_at_layer", message: `is an access setting: only ${allowed} can set it.` };
    if (definition.kind === "server") return { path, code: "settings.not_at_layer", message: `is a server setting, read when the server starts; ${here} cannot set it.` };
    return { path, code: "settings.not_at_layer", message: `cannot be set by ${here}; only ${allowed} can set it.` };
  }
  if (scope !== undefined && definition.scopes?.includes(scope) !== true) return { path, code: "settings.not_at_layer", message: `is not kept per ${scope}.` };
  return undefined;
}

/** Runs the overrides' named refusals over the override settings that passed, and takes back any they refuse. */
function refuseOverrideText(byKey: ReadonlyMap<string, SettingDefinition<unknown>>, values: Record<string, unknown>, issues: SettingsIssue[]): void {
  const carried = Object.fromEntries(Object.entries(values).filter(([key]) => byKey.get(key)?.carrier === "overrides"));
  if (Object.keys(carried).length === 0) return;
  const parsed = fluxNodeOverridesSchema.safeParse(nestSettingsValues(carried));
  if (parsed.success) return;
  for (const issue of parsed.error.issues) {
    const params = issue.code === z.ZodIssueCode.custom ? (issue.params as { code?: unknown } | undefined) : undefined;
    const code = typeof params?.code === "string" && params.code.startsWith("overrides.") ? (params.code as `overrides.${string}`) : "settings.invalid";
    issues.push({ path: issue.path, code, message: issue.message });
    const taken = Object.keys(carried).filter((key) => (issue.path.length === 0 ? byKey.get(key)?.merge === "entries" || key === "judgeCriteria" : startsWith(issue.path, key.split("."))));
    for (const key of taken) delete values[key];
  }
}

function startsWith(path: readonly (string | number)[], prefix: readonly string[]): boolean {
  return prefix.length <= path.length && prefix.every((segment, index) => path[index] === segment);
}
