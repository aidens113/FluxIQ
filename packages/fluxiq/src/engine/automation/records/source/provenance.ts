import type { JsonValue } from "../../../../core/index.ts";
import type { AutomationStudioDatasetCaptureDataValue } from "./data-value.ts";
import type { AutomationStudioDatasetCaptureSourceMarker as Marker } from "./source-marker.ts";

const properties = new WeakMap<object, Map<string, Marker>>();
const objects = new WeakMap<object, Marker>();
const issued = new WeakSet<object>();

function marker(data: AutomationStudioDatasetCaptureDataValue, path: string): Marker {
  const result: Marker = { $source: { recordsCapture: data.recordsCapture, sourceState: data.sourceState, path } };
  issued.add(result);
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
  const child: Marker = { $source: { ...parent.$source, path: `${parent.$source.path}.${key}` } };
  issued.add(child);
  return child;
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
  const extended: Marker = { $source: { ...result.$source, path: [result.$source.path, ...rest].join(".") } };
  issued.add(extended);
  return extended;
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
  alias(from: object, fromKey: string, to: object, toKey: string): void { set(to, toKey, at(from, fromKey)); },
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
    const pending: Array<{ value: JsonValue; path: string }> = [{ value: records, path: "records" }];
    while (pending.length) {
      const item = pending.pop()!;
      if (!item.value || typeof item.value !== "object" || found.has(item.value)) continue;
      const prior = objects.get(item.value);
      const source = prior && prior.$source.recordsCapture.captureId === data.recordsCapture.captureId ? marker(data, prior.$source.path) : marker(data, item.path);
      found.set(item.value, source);
      objects.set(item.value, source);
      for (const [key, value] of Object.entries(item.value)) {
        if (value && typeof value === "object") pending.push({ value, path: `${item.path}.${key}` });
      }
    }
    return found;
  }
};
