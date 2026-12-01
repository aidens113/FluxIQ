import type { EnvironmentViewIssue } from "./issue.ts";

/** The outcome of `checkEnvironmentView`. */
export type EnvironmentViewCheck = { ok: true } | { ok: false; issues: readonly EnvironmentViewIssue[] };
