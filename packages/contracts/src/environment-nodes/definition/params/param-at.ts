/** The value at a path of a call's parameters (`columns.0.node`), or undefined where it holds none. */
export function environmentParamAt(params: Readonly<Record<string, unknown>>, path: string): unknown {
  let value: unknown = params;
  for (const key of path.split(".")) {
    if (typeof value !== "object" || value === null) return undefined;
    if (Array.isArray(value) ? !/^(?:0|[1-9][0-9]*)$/u.test(key) : !Object.hasOwn(value, key)) return undefined;
    value = (value as Record<string, unknown>)[key];
  }
  return value;
}
