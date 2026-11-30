/** What a frozen plain JSON container holds, read through own data descriptors only. */
export type AutomationStudioRecordJsonOwnContainer = { array: true; length: number } | { array: false; keys: readonly string[] };

const canonicalKeys = new WeakMap<object, readonly string[]>();

function descriptor(container: object, key: string): PropertyDescriptor | undefined {
  const found = Object.getOwnPropertyDescriptor(container, key);
  if (found && (found.get !== undefined || found.set !== undefined || !("value" in found))) throw new Error("records.invalid_json");
  return found;
}

function open(container: object, canonical: boolean): AutomationStudioRecordJsonOwnContainer {
  if (Array.isArray(container)) {
    if (!Object.isFrozen(container)) throw new Error("records.mutable_json");
    const length: unknown = descriptor(container, "length")?.value;
    if (typeof length !== "number" || !Number.isSafeInteger(length) || length < 0) throw new Error("records.invalid_json");
    return { array: true, length };
  }
  const prototype = Object.getPrototypeOf(container);
  if (prototype !== Object.prototype && prototype !== null) throw new Error("records.invalid_json");
  if (!Object.isFrozen(container)) throw new Error("records.mutable_json");
  const cached = canonical ? canonicalKeys.get(container) : undefined;
  if (cached) return { array: false, keys: cached };
  const keys = Object.keys(container).filter((key) => {
    const found = descriptor(container, key);
    if (!found) throw new Error("records.invalid_json");
    return found.value !== undefined;
  });
  if (!canonical) return { array: false, keys: Object.freeze(keys) };
  const sorted = Object.freeze(keys.sort());
  canonicalKeys.set(container, sorted);
  return { array: false, keys: sorted };
}

/**
 * Descriptor-only reads of a frozen plain JSON container. Getters, setters and
 * inherited members are never invoked; an accessor or non-plain prototype is
 * `records.invalid_json`, and a container that is not frozen is
 * `records.mutable_json`. Undefined object members are omitted and array holes
 * read as null, exactly as canonical encoding spells them.
 */
export const automationStudioRecordJsonOwnData = {
  open,
  get(container: object, key: string | number): unknown {
    const found = descriptor(container, String(key));
    if (Array.isArray(container)) return found?.value ?? null;
    if (!found) throw new Error("records.invalid_json");
    return found.value;
  }
};
