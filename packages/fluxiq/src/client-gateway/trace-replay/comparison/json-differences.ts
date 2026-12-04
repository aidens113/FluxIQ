// The paths at which two JSON values differ (traces and offline trials, P3).
// Arrays compare item by item; objects key by key, and, when `ordered`, also by
// key order (source plan 3.3 keeps key order), reported as `<path> (key
// order)`. A path is dotted, with array items as `[n]`; the root is its own
// prefix.

import { deepFold } from "@fluxiq/contracts/json";

export function clientGatewayTraceJsonDifferences(whole: unknown, other: unknown, from: string, ordered: boolean): string[] {
  const differences: string[] = [];
  deepFold<Pair, void>({ left: whole, right: other, path: from, missing: false }, ({ left, right, path, missing }) => {
    const before = differences.length;
    if (Array.isArray(left) && Array.isArray(right) && left.length === right.length) {
      return { inner: left.map((item: unknown, index): Pair => ({ left: item, right: right[index] as unknown, path: `${path}[${index}]`, missing: false })), close: () => undefined };
    }
    if (missing || !isRecord(left) || !isRecord(right)) {
      if (missing || !Object.is(left, right) || Array.isArray(left)) differences.push(path);
      return { result: undefined };
    }
    const leftKeys = Object.keys(left);
    const rightKeys = Object.keys(right);
    return {
      inner: [...new Set([...leftKeys, ...rightKeys])].map((key): Pair => ({ left: left[key], right: right[key], path: path === "" ? key : `${path}.${key}`, missing: !Object.hasOwn(left, key) || !Object.hasOwn(right, key) })),
      close: () => {
        if (ordered && differences.length === before && leftKeys.join("\u0000") !== rightKeys.join("\u0000")) differences.push(`${path} (key order)`);
      }
    };
  });
  return differences;
}

/** Two values being compared, where they are, and whether only one side has one. */
type Pair = { left: unknown; right: unknown; path: string; missing: boolean };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
