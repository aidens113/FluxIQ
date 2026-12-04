/**
 * A copy of `value` with the secret values of every environment node in it
 * dropped, wherever the nodes sit. A node is any object with an `attributes`
 * object and a `secret` list of attribute names; each named attribute is
 * removed and the `secret` list itself is kept, so a reader still knows that
 * something was withheld. Nothing else is touched, and what holds no secret
 * value comes back as the same object, so a payload without one costs no copy.
 * Core never needs a secret value: identity, the model's view and digests all
 * skip them, so a client drops them before sending and Core drops them again
 * wherever a payload arrives.
 */
export function withoutEnvironmentSecretValues<T>(value: T): T {
  // What is still being screened, outermost first: a list rather than calls inside calls, so depth never matters.
  const open: Open[] = [];
  const done = new Map<object, unknown>();
  const enter = (item: unknown): Screened => {
    if (typeof item !== "object" || item === null) return { result: item };
    if (done.has(item)) return { result: done.get(item) };
    done.set(item, item);
    const list = Array.isArray(item);
    if (!list && !isPlainRecord(item)) return { result: item };
    const entries = list ? Array.from(item, (inner: unknown, index): [string, unknown] => [String(index), inner]) : Object.entries(item);
    open.push({ value: item, list, entries, screened: [] });
    return undefined;
  };
  let last = enter(value);
  for (let at = open.at(-1); at !== undefined; at = open.at(-1)) {
    if (last !== undefined) at.screened.push(last.result);
    if (at.screened.length < at.entries.length) {
      last = enter(at.entries[at.screened.length]![1]);
      // Opened: the object now on top has nothing screened yet, so nothing is handed to it.
      continue;
    }
    open.pop();
    const result = closed(at);
    done.set(at.value, result);
    last = { result };
  }
  return last!.result as T;
}

/** What an item came out as, or nothing where it was opened and is still to be screened. */
type Screened = { result: unknown } | undefined;

/**
 * An object being screened, and its members screened so far, in order. `done`
 * maps each object already met to its screened copy, so an object a payload
 * holds twice is screened once and the same copy stands in both places. An
 * object met again while it is still being screened (only an in-process value
 * can loop) is left as it was there.
 */
type Open = { value: object; list: boolean; entries: readonly (readonly [string, unknown])[]; screened: unknown[] };

function closed(open: Open): unknown {
  const changed = open.entries.some(([, item], index) => item !== open.screened[index]);
  if (open.list) return changed ? open.screened : open.value;
  // Built with `Object.fromEntries`, which defines each key as data, so a key such as `__proto__` stays a key.
  const record = changed ? Object.fromEntries(open.entries.map(([key], index) => [key, open.screened[index]])) : open.value;
  return withoutNodeSecrets(record as Record<string, unknown>);
}

function withoutNodeSecrets(record: Record<string, unknown>): Record<string, unknown> {
  const attributes = record.attributes;
  const secret = record.secret;
  if (secret === undefined || !isPlainRecord(attributes)) return record;
  // A `secret` that is not a list is malformed, and it fails toward hiding: a string names one attribute, and anything else drops every attribute value of the node.
  const names = Array.isArray(secret) ? new Set(secret.filter((name): name is string => typeof name === "string")) : typeof secret === "string" ? new Set([secret]) : undefined;
  const kept = names === undefined ? [] : Object.entries(attributes).filter(([name]) => !names.has(name));
  if (kept.length === Object.keys(attributes).length) return record;
  return Object.fromEntries(Object.entries(record).map(([key, item]) => [key, key === "attributes" ? Object.fromEntries(kept) : item]));
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
