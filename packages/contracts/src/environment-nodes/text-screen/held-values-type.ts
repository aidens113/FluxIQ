import type { EnvironmentTextToken } from "./token-type.ts";

/**
 * The secrets a client's own words are checked against, made by `environmentHeldValues`: each value as its whole tokens,
 * filed under the keys its first token may be matched by. Opaque to a reader; hand it to `environmentTextScreen`.
 */
export type EnvironmentHeldValues = {
  readonly byFirstKey: ReadonlyMap<string, readonly (readonly EnvironmentTextToken[])[]>;
};
