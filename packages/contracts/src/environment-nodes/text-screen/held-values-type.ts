import type { EnvironmentTextToken } from "./token-type.ts";

/**
 * The values text is checked against, made by `environmentHeldValues`: each value as its whole tokens, filed under the
 * keys its first token may be matched by. Opaque to a reader; hand it to the text checks.
 */
export type EnvironmentHeldValues = {
  readonly byFirstKey: ReadonlyMap<string, readonly (readonly EnvironmentTextToken[])[]>;
};
