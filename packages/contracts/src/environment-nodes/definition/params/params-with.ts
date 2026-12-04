/**
 * A copy of a call's parameters with the value at each given path replaced, or
 * left out where the replacement is undefined. What the paths do not pass
 * through is shared, and the call itself is not changed. A path the parameters
 * do not hold is ignored.
 */
export function environmentParamsWith<Params extends Readonly<Record<string, unknown>>>(params: Params, replacements: Readonly<Record<string, unknown>>): Params {
  let out: unknown = params;
  for (const [path, replacement] of Object.entries(replacements)) out = replaced(out, path.split("."), replacement);
  return out as Params;
}

function replaced(value: unknown, path: readonly string[], replacement: unknown): unknown {
  const [key, ...rest] = path;
  if (key === undefined) return replacement;
  if (Array.isArray(value)) {
    const index = Number(key);
    return Number.isInteger(index) && index >= 0 && index < value.length ? value.map((item: unknown, at) => (at === index ? replaced(item, rest, replacement) : item)) : value;
  }
  if (typeof value !== "object" || value === null || !Object.hasOwn(value, key)) return value;
  return Object.fromEntries(Object.entries(value).flatMap(([name, inner]: [string, unknown]) => {
    const next = name === key ? replaced(inner, rest, replacement) : inner;
    return next === undefined ? [] : [[name, next]];
  }));
}
