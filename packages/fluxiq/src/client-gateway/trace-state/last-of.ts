/** The last of `all` that `is` says is one; undefined where none is. Read from the end. */
export function clientGatewayTraceStateLastOf<T>(all: readonly T[], is: (one: T) => boolean): T | undefined {
  for (let at = all.length - 1; at >= 0; at -= 1) {
    const one = all[at] as T;
    if (is(one)) return one;
  }
  return undefined;
}
