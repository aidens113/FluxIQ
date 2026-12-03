// The nested shape every layer writes (`{ deadlines: { llmCallMs: 30000 } }`, the shape of a
// FluxNode's `options` and `overrides` merged) to the flat values the resolver reads.

import type { SettingsRegistry } from "./definition.ts";

/**
 * - `values`: each registered key the object reaches, with its value as written;
 * - `unknown`: each path, by segment, that is neither a key nor a group of keys;
 * - `notGroups`: each group path (`["deadlines"]`) whose value is not an object.
 */
export type FlattenedSettings = { values: Record<string, unknown>; unknown: string[][]; notGroups: string[][] };

/** Walks `nested` along the registry's keys. A registered key's value is a leaf, whatever its shape (`prompts` is a map). */
export function flattenSettingsValues(registry: SettingsRegistry, nested: Readonly<Record<string, unknown>>): FlattenedSettings {
  const keys = new Set(registry.map((definition) => definition.key));
  const groups = new Set<string>();
  for (const key of keys) {
    const parts = key.split(".");
    for (let index = 1; index < parts.length; index += 1) groups.add(parts.slice(0, index).join("."));
  }
  const out: FlattenedSettings = { values: {}, unknown: [], notGroups: [] };
  const walk = (node: Readonly<Record<string, unknown>>, prefix: readonly string[]): void => {
    for (const [name, value] of Object.entries(node)) {
      const segments = [...prefix, name];
      const path = segments.join(".");
      if (keys.has(path)) out.values[path] = value;
      else if (!groups.has(path)) out.unknown.push(segments);
      else if (typeof value === "object" && value !== null && !Array.isArray(value)) walk(value as Record<string, unknown>, segments);
      else if (value !== undefined) out.notGroups.push(segments);
    }
  };
  walk(nested, []);
  return out;
}
