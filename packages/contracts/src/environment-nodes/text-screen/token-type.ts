/**
 * One whole token of text, as the keys it may be matched by. A word has one key, its normalised lower-case spelling. A
 * number has one key for each way its spelling can be read (`4,821` is 4821, and also 4.821), so two spellings of one
 * number share a key.
 */
export type EnvironmentTextToken = readonly string[];
