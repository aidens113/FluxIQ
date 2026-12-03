/** One problem: `at`, the name in the file it is about (`settings.retries`; absent for the file as a whole), and what is wrong. */
export type ServerSettingsProblem = { readonly at?: string; readonly problem: string };
