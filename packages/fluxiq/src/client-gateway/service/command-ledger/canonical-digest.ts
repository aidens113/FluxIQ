import { createHash } from "node:crypto";

type Limits = { maxDepth?: number; maxBytes?: number; maxNodes?: number };

/** A container being written: its fields' values in the order they are written, and which is next. */
type Open = { item: object; array: boolean; keys: readonly string[]; length: number; values: { [key: string]: PropertyDescriptor }; next: number };

/**
 * Exact plain JSON, streamed in canonical order without buffering the encoded document. Read over a list of the
 * containers still open rather than by calls inside calls, so a limit on depth is only ever one the caller sets.
 */
export function clientGatewayCanonicalDigest(value: unknown, limits: Limits): string {
  const hash = createHash("sha256");
  const ancestors = new Set<object>();
  let bytes = 0;
  let nodes = 0;
  const append = (text: string) => {
    if (limits.maxBytes !== undefined) {
      bytes += Buffer.byteLength(text, "utf8");
      if (bytes > limits.maxBytes) {
        throw new Error("command_ledger.hash_size_limit");
      }
    }
    hash.update(text);
  };
  const compareKeys = (left: string, right: string): number => {
    const a = Array.from(left, char => char.codePointAt(0)!);
    const b = Array.from(right, char => char.codePointAt(0)!);
    for (let index = 0; index < Math.min(a.length, b.length); index++) {
      if (a[index] !== b[index]) {
        return a[index]! - b[index]!;
      }
    }
    return a.length - b.length;
  };
  const open: Open[] = [];
  const visit = (item: unknown): void => {
    if (limits.maxDepth !== undefined && open.length > limits.maxDepth || limits.maxNodes !== undefined && ++nodes > limits.maxNodes) {
      throw new Error("command_ledger.hash_structure_limit");
    }
    if (item === null || typeof item === "string" || typeof item === "boolean" || typeof item === "number" && Number.isFinite(item)) {
      append(JSON.stringify(item));
      return;
    }
    if (typeof item !== "object" || ancestors.has(item)) {
      throw new Error("command_ledger.invalid_digest_value");
    }
    const array = Array.isArray(item);
    const prototype = Object.getPrototypeOf(item);
    if (array ? prototype !== Array.prototype : prototype !== Object.prototype && prototype !== null) {
      throw new Error("command_ledger.nonplain_digest_value");
    }
    const ownKeys = Reflect.ownKeys(item);
    if (ownKeys.some(key => typeof key !== "string") || limits.maxNodes !== undefined && ownKeys.length > limits.maxNodes + 1) {
      throw new Error("command_ledger.invalid_digest_fields");
    }
    const descriptors = Object.getOwnPropertyDescriptors(item);
    const fields = (ownKeys as string[]).filter(key => !array || key !== "length");
    if (fields.some(key => !descriptors[key]!.enumerable || !Object.hasOwn(descriptors[key]!, "value"))) {
      throw new Error("command_ledger.invalid_digest_fields");
    }
    const length: number = array ? descriptors.length!.value : 0;
    if (array && (
      limits.maxNodes !== undefined && length > limits.maxNodes
      || fields.length !== length
      || fields.some(key => !/^(0|[1-9][0-9]*)$/.test(key) || Number(key) >= length)
    )) {
      throw new Error("command_ledger.invalid_digest_array");
    }
    ancestors.add(item);
    append(array ? "[" : "{");
    const keys = array ? fields : fields.sort(compareKeys);
    open.push({ item, array, keys, length: array ? length : keys.length, values: descriptors as Open["values"], next: 0 });
  };
  visit(value);
  for (let at = open.at(-1); at !== undefined; at = open.at(-1)) {
    const index = at.next++;
    if (index === at.length) {
      append(at.array ? "]" : "}");
      ancestors.delete(at.item);
      open.pop();
      continue;
    }
    const key = at.array ? String(index) : at.keys[index]!;
    if (index) {
      append(",");
    }
    if (!at.array) {
      append(JSON.stringify(key));
      append(":");
    }
    visit(at.values[key]!.value);
  }
  return `sha256:${hash.digest("hex")}`;
}
