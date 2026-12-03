/** What a person may change at once, by setting key: a value to set it, or `null` to leave it to the layers below. Absent keys are untouched. */
export type SettingsChange = Readonly<Record<string, unknown>>;
