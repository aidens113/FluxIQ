// The digest of a value Core delivered (traces and offline trials, P3): the
// lower-case hex SHA-256 of its canonical JSON -- object keys sorted by code
// point, arrays in order, a property whose value is `undefined` left out as the
// wire leaves it out -- so a replay is compared on what Core derived, not only
// on what it received. A value that is not JSON data (a cycle, a function, a
// non-finite number, a class instance) has no digest and reads `unhashable`;
// the tap never throws into the gateway.

import { createHash } from "node:crypto";

/** What a value that is not JSON data reads as, in place of a digest. */
const UNHASHABLE = "unhashable";

export function clientGatewayTraceDeliveredDigest(value: unknown): string {
  let text: string;
  try {
    text = canonical(value);
  } catch {
    /* best-effort: a value that is not JSON data has no canonical form, so it is named unhashable instead */
    return UNHASHABLE;
  }
  return createHash("sha256").update(text).digest("hex");
}

/** A container being written: what it holds, in the order it is written, and which of it is next. */
type Open = { container: object; items: readonly { before: string; value: unknown }[]; next: number; end: string };

/** The canonical text, written over a list of the containers still open rather than by calls inside calls, so how deep a value nests never matters. */
function canonical(value: unknown): string {
  const text: string[] = [];
  const open: Open[] = [];
  const ancestors = new Set<object>();
  const write = (item: unknown): void => {
    if (item === null || typeof item === "string" || typeof item === "boolean") text.push(JSON.stringify(item));
    else if (typeof item === "number") {
      if (!Number.isFinite(item)) throw new Error("a non-finite number is not JSON data");
      text.push(JSON.stringify(item));
    } else if (typeof item !== "object") throw new Error(`a ${typeof item} is not JSON data`);
    else {
      if (ancestors.has(item)) throw new Error("a cycle is not JSON data");
      ancestors.add(item);
      const array = Array.isArray(item);
      open.push({ container: item, items: array ? itemsOf(item) : fieldsOf(item), next: 0, end: array ? "]" : "}" });
      text.push(array ? "[" : "{");
    }
  };
  write(value);
  for (let at = open.at(-1); at !== undefined; at = open.at(-1)) {
    const item = at.items[at.next];
    if (item === undefined) {
      text.push(at.end);
      ancestors.delete(at.container);
      open.pop();
      continue;
    }
    text.push(at.next === 0 ? item.before : `,${item.before}`);
    at.next += 1;
    write(item.value);
  }
  return text.join("");
}

function itemsOf(value: readonly unknown[]): Open["items"] {
  return Array.from(value, (item) => ({ before: "", value: item === undefined ? null : item }));
}

function fieldsOf(value: object): Open["items"] {
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) throw new Error("only a plain object is JSON data");
  const entries = Object.entries(value).filter((entry) => entry[1] !== undefined);
  entries.sort((left, right) => compareCodePoints(left[0], right[0]));
  return entries.map(([key, field]) => ({ before: `${JSON.stringify(key)}:`, value: field as unknown }));
}

function compareCodePoints(left: string, right: string): number {
  const a = Array.from(left, (char) => char.codePointAt(0) ?? 0);
  const b = Array.from(right, (char) => char.codePointAt(0) ?? 0);
  for (let index = 0; index < Math.min(a.length, b.length); index += 1) {
    const difference = (a[index] ?? 0) - (b[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return a.length - b.length;
}
