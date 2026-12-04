/** What one value comes to: a result at once, or what its inner values' results come to, given in their order. */
export type DeepFoldStep<Value, Result> = { result: Result } | { inner: readonly Value[]; close(results: Result[]): Result };

/**
 * What a nested value comes to, worked out from the inside out. `step` is asked
 * of each value before those inside it, in order, and `close` once all of them
 * have a result: the order a function calling itself would take, over a list of
 * the values still open instead, so how deep the value nests never matters.
 */
export function deepFold<Value, Result>(value: Value, step: (value: Value) => DeepFoldStep<Value, Result>): Result {
  const open: { inner: readonly Value[]; close(results: Result[]): Result; results: Result[] }[] = [];
  let next = value;
  for (;;) {
    const taken = step(next);
    let last: { result: Result } | undefined;
    if ("inner" in taken) open.push({ inner: taken.inner, close: taken.close, results: [] });
    else last = taken;
    for (;;) {
      const at = open.at(-1);
      if (last !== undefined) {
        if (at === undefined) return last.result;
        at.results.push(last.result);
      }
      if (at!.results.length < at!.inner.length) {
        next = at!.inner[at!.results.length]!;
        break;
      }
      open.pop();
      last = { result: at!.close(at!.results) };
    }
  }
}
