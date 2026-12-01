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
  return screened(value, new Map()) as T;
}

/**
 * `done` maps each object already met to its screened copy, so an object a
 * payload holds twice is screened once and the same copy stands in both
 * places. An object met again while it is still being screened (only an
 * in-process value can loop) is left as it was there.
 */
function screened(value: unknown, done: Map<object, unknown>): unknown {
  if (typeof value !== "object" || value === null) return value;
  if (done.has(value)) return done.get(value);
  done.set(value, value);
  const result = screenedObject(value, done);
  done.set(value, result);
  return result;
}

function screenedObject(value: object, done: Map<object, unknown>): unknown {
  if (Array.isArray(value)) {
    const items = value.map((item: unknown) => screened(item, done));
    return items.some((item, index) => item !== value[index]) ? items : value;
  }
  if (!isPlainRecord(value)) return value;
  const entries = Object.entries(value);
  const next = entries.map(([key, item]): [string, unknown] => [key, screened(item, done)]);
  const changed = next.some(([, item], index) => item !== entries[index]![1]);
  // Built with `Object.fromEntries`, which defines each key as data, so a key such as `__proto__` stays a key.
  const record = changed ? Object.fromEntries(next) as Record<string, unknown> : value;
  return withoutNodeSecrets(record);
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
