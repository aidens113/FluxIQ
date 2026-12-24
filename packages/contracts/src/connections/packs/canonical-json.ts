const ORDER_BEFORE = -1;
const ORDER_AFTER = 1;
const ORDER_EQUAL = 0;

function compareCodeUnits(left: string, right: string): number {
  if (left < right) return ORDER_BEFORE;
  if (left > right) return ORDER_AFTER;
  return ORDER_EQUAL;
}

/** Deterministic canonical JSON serialization with sorted keys and omitted undefined fields. */
export function serializeCanonicalJson(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "boolean" || typeof value === "string") {
    return JSON.stringify(value);
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new TypeError("connections.canonical_json_non_finite_number");
    }
    return JSON.stringify(Object.is(value, -0) ? 0 : value);
  }
  if (Array.isArray(value)) {
    const encodedItems = value.map((item) =>
      item === undefined ? "null" : serializeCanonicalJson(item)
    );
    return `[${encodedItems.join(",")}]`;
  }
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).sort(compareCodeUnits);
    const entries: string[] = [];
    for (const key of keys) {
      const entryValue = record[key];
      if (entryValue === undefined) continue;
      entries.push(`${JSON.stringify(key)}:${serializeCanonicalJson(entryValue)}`);
    }
    return `{${entries.join(",")}}`;
  }
  throw new TypeError(`connections.canonical_json_unsupported_type:${typeof value}`);
}
