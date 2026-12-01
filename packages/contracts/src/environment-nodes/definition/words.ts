/** The nouns Core's own text uses when no model call is involved, such as "screen" and "control". */
export type EnvironmentWords = { view: string; node: string };

/** What `defineEnvironment` uses when `words` is omitted. */
export const DEFAULT_ENVIRONMENT_WORDS: Readonly<EnvironmentWords> = Object.freeze({ view: "view", node: "item" });
