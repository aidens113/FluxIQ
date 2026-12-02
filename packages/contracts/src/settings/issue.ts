// What is wrong with a value where it enters (settings plan, "Validation where each value enters").

/**
 * - `settings.unknown`: the path is not a setting;
 * - `settings.not_at_layer`: the setting exists, but this layer (or this scope) may not set it;
 * - `settings.invalid`: the value does not fit the setting;
 * - `settings.record`: the setting is a pointer to records kept elsewhere, never a value.
 */
export const SETTINGS_ISSUE_CODES = Object.freeze(["settings.unknown", "settings.not_at_layer", "settings.invalid", "settings.record"] as const);

export type SettingsIssueCode = (typeof SETTINGS_ISSUE_CODES)[number];

/**
 * One problem: the `path` to it, by segment (`["deadlines", "llmCallMs"]`, `["prompts", "core.output_rules"]`;
 * empty for the value as a whole), a `code` (one of `SETTINGS_ISSUE_CODES`, or the named override refusal,
 * such as `overrides.section_locked`), and a plain `message`. An entry point joins the path with
 * dots and prefixes where the value came from: `<where>: <path>: <message>`.
 */
export type SettingsIssue = { path: readonly (string | number)[]; code: SettingsIssueCode | `overrides.${string}`; message: string };
