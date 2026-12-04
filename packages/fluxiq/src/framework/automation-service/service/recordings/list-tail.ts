const INDEX = /^(?:0|[1-9]\d*)$/u;

/**
 * What of `list` comes from `start` on, as a list that reads `list` itself: an array to whoever reads one, its items
 * never copied, so it costs the same however long the list is. It is only read; changing it is refused.
 */
export function listTail<T>(list: readonly T[], start: number): readonly T[] {
  const length = Math.max(0, list.length - start);
  const placeOf = (key: string | symbol): number | undefined => {
    if (typeof key !== "string" || !INDEX.test(key)) return undefined;
    const place = Number(key);
    return place < length ? place : undefined;
  };
  return new Proxy<T[]>([], {
    get(target, key, receiver) {
      if (key === "length") return length;
      const place = placeOf(key);
      return place === undefined ? Reflect.get(target, key, receiver) as unknown : list[start + place];
    },
    has: (target, key) => placeOf(key) !== undefined || Reflect.has(target, key),
    ownKeys: () => [...Array.from({ length }, (_, place) => String(place)), "length"],
    getOwnPropertyDescriptor(target, key) {
      const place = placeOf(key);
      if (place !== undefined) return { value: list[start + place], enumerable: true, configurable: true, writable: true };
      return key === "length" ? { value: length, enumerable: false, configurable: false, writable: true } : Reflect.getOwnPropertyDescriptor(target, key);
    },
    set: () => false,
    defineProperty: () => false,
    deleteProperty: () => false,
    preventExtensions: () => false,
    setPrototypeOf: () => false
  });
}
