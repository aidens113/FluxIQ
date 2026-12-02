/** What a person may change at once: a setting set to true or false, or `null` to leave it to the layers below. Absent keys are untouched. */
export type AutomationStudioOfflineSettingsChange = { readonly recordings?: boolean | null; readonly offlineEngine?: boolean | null };
