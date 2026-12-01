// A browser's `fetch` refuses to run with any `this` but the global one ("Illegal
// invocation"), and the transport calls it as a property of its options. The default
// therefore calls the global fetch, never a detached copy of it.

/** `given`, or a fetch that always calls the global one as it expects. */
export function boundFetch(given: typeof fetch | undefined): typeof fetch {
  return given ?? ((input, init) => globalThis.fetch(input, init));
}
