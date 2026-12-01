import type { JsonValue } from "../../../../core/index.ts";
import type { AutomationStudioDatasetCaptureDataValue } from "./data-value.ts";
import type { AutomationStudioDatasetCaptureSourceMarker } from "./source-marker.ts";
import type { ResultDataGraphTraceMarker } from "../../../../components/automation/data/result-graph/index.ts";

type Marker = AutomationStudioDatasetCaptureSourceMarker | ResultDataGraphTraceMarker;

const properties = new WeakMap<object, Map<string, Marker>>();
const objects = new WeakMap<object, Marker>();
const issued = new WeakSet<object>();
type SourceLocation = { key: string; parent?: SourceLocation | undefined };
const locations = new WeakMap<object, SourceLocation>();

function marker(data: AutomationStudioDatasetCaptureDataValue, path: string, location: SourceLocation): Marker {
  const result: Marker = { $source: { recordsCapture: data.recordsCapture, sourceState: data.sourceState, path } };
  issued.add(result);
  locations.set(result, location);
  return result;
}

function extend(parent: Marker, segments: readonly string[]): Marker {
  const result: Marker = "$source" in parent
    ? { $source: { ...parent.$source, path: [parent.$source.path, ...segments].join(".") } }
    : { $dataGraph: { ...parent.$dataGraph, path: parent.$dataGraph.path + segments.map(key => "/" + key.replace(/~/gu, "~0").replace(/\//gu, "~1")).join("") } };
  issued.add(result);
  let location = locations.get(parent);
  if (location) {
    for (const key of segments) location = { key, parent: location };
    locations.set(result, location);
  }
  return result;
}

function set(holder: object, key: string, value: Marker | undefined): void {
  if (!value) {
    properties.get(holder)?.delete(key);
    return;
  }
  const entries = properties.get(holder) ?? new Map<string, Marker>();
  entries.set(key, value);
  properties.set(holder, entries);
}

function at(holder: object, key: string): Marker | undefined {
  const value: unknown = Object.getOwnPropertyDescriptor(holder, key)?.value;
  const direct = properties.get(holder)?.get(key) ?? (value && typeof value === "object" ? objects.get(value) : undefined);
  if (direct) return direct;
  const parent = objects.get(holder);
  if (!parent || !Object.hasOwn(holder, key)) return undefined;
  return extend(parent, [key]);
}

function path(holder: object, key: string, segments: readonly string[] = []): Marker | undefined {
  let result = at(holder, key);
  let value: unknown = Object.getOwnPropertyDescriptor(holder, key)?.value;
  let rest = [...segments];
  for (const segment of segments) {
    if (result) break;
    if (!value || typeof value !== "object" || !Object.hasOwn(value, segment)) return undefined;
    result = at(value, segment);
    value = Object.getOwnPropertyDescriptor(value, segment)?.value;
    rest = rest.slice(1);
  }
  if (!result || !rest.length) return result;
  return extend(result, rest);
}

function markPath(holder: object, segments: readonly string[], value: Marker): void {
  let current: unknown = holder;
  for (const segment of segments.slice(0, -1)) {
    if (!current || typeof current !== "object" || !Object.hasOwn(current, segment)) return;
    current = Object.getOwnPropertyDescriptor(current, segment)?.value;
  }
  const key = segments.at(-1);
  if (current && typeof current === "object" && key !== undefined) set(current, key, value);
}

/** Positional provenance only: equal primitive values at other paths gain no marker. */
export const automationStudioDatasetCaptureProvenance = {
  at,
  path,
  markPath,
  set,
  object(value: object): Marker | undefined { return objects.get(value); },
  isMarker(value: object): boolean { return issued.has(value); },
  /** Exact JSON Pointer (DataLineage.pointer grammar), never reconstructed from legacy dotted trace text. */
  pointer(value: object): string | undefined {
    let location = locations.get(value);
    if (!location) return undefined;
    const segments: string[] = [];
    while (location) {
      segments.push(location.key.replace(/~/gu, "~0").replace(/\//gu, "~1"));
      location = location.parent;
    }
    return "/" + segments.reverse().join("/");
  },
  computed(holder: object, key: string, value: JsonValue, origin: ResultDataGraphTraceMarker): Map<object, Marker> {
    issued.add(origin);
    set(holder, key, origin);
    // The sentinel also activates a trace-summary walk for a scalar-only computed result.
    const found = new Map<object, Marker>([[origin, origin]]);
    // Every graph data port is registered at its root. Do not walk or construct paths for an entire deep source.
    if (value && typeof value === "object") {
      const prior = objects.get(value);
      if (!prior) objects.set(value, origin);
      found.set(value, prior ?? origin);
    }
    return found;
  },
  alias(from: object, fromKey: string, to: object, toKey: string): void { set(to, toKey, at(from, fromKey)); },
  /** Match object-spread precedence exactly, including clearing provenance on an unrelated equal-value overwrite. */
  merge(left: Readonly<Record<string, JsonValue>> | undefined, right: Readonly<Record<string, JsonValue>> | undefined): Record<string, JsonValue> {
    const result = { ...left, ...right };
    for (const key of Object.keys(result)) {
      const owner = right && Object.getOwnPropertyDescriptor(right, key)?.enumerable ? right : left;
      set(result, key, owner ? at(owner, key) : undefined);
    }
    return result;
  },
  copy(from: object, to: object): void {
    for (const key of Object.keys(from)) {
      if (Object.hasOwn(to, key) && Object.getOwnPropertyDescriptor(from, key)?.value === Object.getOwnPropertyDescriptor(to, key)?.value) set(to, key, at(from, key));
    }
  },
  copiedTree(from: object, to: object): void {
    const pending: Array<[object, object]> = [[from, to]];
    const seen = new WeakSet<object>();
    while (pending.length) {
      const [original, copied] = pending.pop()!;
      if (original === copied) continue;
      if (seen.has(copied)) continue;
      seen.add(copied);
      for (const key of Object.keys(copied)) {
        if (!Object.hasOwn(original, key)) continue;
        const left: unknown = Object.getOwnPropertyDescriptor(original, key)?.value;
        const right: unknown = Object.getOwnPropertyDescriptor(copied, key)?.value;
        if (left === right) set(copied, key, at(original, key));
        else if (left && right && typeof left === "object" && typeof right === "object") pending.push([left, right]);
      }
    }
  },
  register(data: AutomationStudioDatasetCaptureDataValue, records: JsonValue = data.records): Map<object, Marker> {
    const found = new Map<object, Marker>();
    const pending: Array<{ value: JsonValue; path: string; location: SourceLocation }> = [{ value: records, path: "records", location: { key: "records" } }];
    while (pending.length) {
      const item = pending.pop()!;
      if (!item.value || typeof item.value !== "object" || found.has(item.value)) continue;
      const prior = objects.get(item.value);
      const source = prior && "$source" in prior && prior.$source.recordsCapture.captureId === data.recordsCapture.captureId
        ? marker(data, prior.$source.path, locations.get(prior) ?? item.location) : marker(data, item.path, item.location);
      found.set(item.value, source);
      objects.set(item.value, source);
      for (const [key, value] of Object.entries(item.value)) {
        if (value && typeof value === "object") pending.push({ value, path: `${item.path}.${key}`, location: { key, parent: item.location } });
      }
    }
    return found;
  }
};
