// The one resolver of every setting (settings plan, "The resolver"); it generalises the offline
// pair's resolver (`offline-settings/resolve.ts`). Pure and browser-safe.
//
// Order, lowest first: Core's default, then server, workspace (its own value, then a person's),
// project (its own, then a Flow's, then a task's), client, fluxnode, run. `replace` takes the
// highest layer that sets a key, `lowest` the smallest value any layer sets, `entries` merges a
// map by id. `fallback` stands only when no layer set the key. Resolution assumes clean layers:
// a value is refused where it enters (`checkSettingsAtLayer`), never dropped here.

import type { SettingDefinition, SettingLayer, SettingsRegistry } from "./definition.ts";
import type { SettingsLayers, SettingsSourceValues } from "./layer-values.ts";
import { SETTING_LAYERS } from "./layers.ts";
import type { ResolvedSetting, ResolvedSettings, ResolvedSettingSource } from "./resolved.ts";
import { SETTING_SCOPES } from "./scopes.ts";

type Contribution = { value: unknown; setBy: SettingLayer; from?: string | undefined };

const ABOVE_DEFAULT = SETTING_LAYERS.filter((layer): layer is Exclude<SettingLayer, "default"> => layer !== "default");

/**
 * Every value setting in `registry` resolved over `layers`. Pointer entries (`record`) are
 * records kept by their own programs, not values, and are left out.
 */
export function resolveSettings(input: { registry: SettingsRegistry; layers: SettingsLayers }): ResolvedSettings {
  const byKey = new Map(input.registry.map((definition) => [definition.key, definition]));
  const out: Record<string, ResolvedSetting> = {};
  const resolving = new Set<string>();
  const resolveKey = (definition: SettingDefinition<unknown>): ResolvedSetting => {
    const done = out[definition.key];
    if (done !== undefined) return done;
    if (resolving.has(definition.key)) throw new Error(`The setting ${definition.key} falls back to itself through ${[...resolving].join(", ")}.`);
    resolving.add(definition.key);
    let resolved = merged(definition, contributions(definition, input.layers));
    if (resolved.setBy === "default" && definition.fallback !== undefined) {
      const other = byKey.get(definition.fallback);
      if (other === undefined) throw new Error(`The setting ${definition.key} falls back to ${definition.fallback}, which is not in the registry.`);
      const standIn = resolveKey(other);
      if (standIn.value !== undefined) resolved = { ...sourceOf(standIn), value: standIn.value, via: other.key };
    }
    resolving.delete(definition.key);
    out[definition.key] = resolved;
    return resolved;
  };
  for (const definition of input.registry) if (definition.record === undefined) resolveKey(definition);
  return out;
}

function contributions(definition: SettingDefinition<unknown>, layers: SettingsLayers): Contribution[] {
  const list: Contribution[] = [];
  const take = (source: SettingsSourceValues | undefined, setBy: SettingLayer): void => {
    const values = source?.values;
    if (values === undefined || !Object.prototype.hasOwnProperty.call(values, definition.key)) return;
    const value = values[definition.key];
    if (value === undefined || value === null) return;
    list.push({ value, setBy, from: source?.from });
  };
  for (const layer of ABOVE_DEFAULT) {
    const given = layers[layer];
    if (given === undefined) continue;
    take(given, layer);
    for (const { scope, layer: home } of SETTING_SCOPES) {
      if (home === layer && definition.scopes?.includes(scope) === true) take(given.scoped?.[scope], layer);
    }
  }
  return list;
}

function merged(definition: SettingDefinition<unknown>, list: readonly Contribution[]): ResolvedSetting {
  if (definition.merge === "entries") return mergedEntries(definition, list);
  let chosen: Contribution | undefined;
  if (definition.merge === "replace") {
    chosen = list.at(-1);
  } else {
    // `lowest`: Core's default counts when it is a number; ties stay with the lower layer.
    chosen = typeof definition.default === "number" ? { value: definition.default, setBy: "default" } : undefined;
    for (const contribution of list) {
      if (typeof contribution.value !== "number") continue;
      if (chosen === undefined || contribution.value < (chosen.value as number)) chosen = contribution;
    }
  }
  return chosen === undefined ? { value: copy(definition.default), setBy: "default" } : { ...sourceOf(chosen), value: chosen.value };
}

/** A map merged by id: a higher layer's entry replaces a lower one whole, and `{ mode: "default" }` drops it. */
function mergedEntries(definition: SettingDefinition<unknown>, list: readonly Contribution[]): ResolvedSetting {
  const value: Record<string, unknown> = isRecord(definition.default) ? (copy(definition.default) as Record<string, unknown>) : {};
  const entries: Record<string, ResolvedSettingSource> = {};
  let top: Contribution | undefined;
  for (const contribution of list) {
    if (!isRecord(contribution.value)) continue;
    top = contribution;
    for (const [id, entry] of Object.entries(contribution.value)) {
      value[id] = entry;
      entries[id] = sourceOf(contribution);
    }
  }
  for (const [id, entry] of Object.entries(value)) {
    if (isRecord(entry) && entry["mode"] === "default") {
      delete value[id];
      delete entries[id];
    }
  }
  return top === undefined ? { value, setBy: "default" } : { ...sourceOf(top), value, entries };
}

function sourceOf(source: { setBy: SettingLayer; from?: string | undefined }): ResolvedSettingSource {
  return source.from === undefined ? { setBy: source.setBy } : { setBy: source.setBy, from: source.from };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A default is shared by every resolution, so an object or array is handed out as a copy. */
function copy(value: unknown): unknown {
  return typeof value === "object" && value !== null ? (JSON.parse(JSON.stringify(value)) as unknown) : value;
}
