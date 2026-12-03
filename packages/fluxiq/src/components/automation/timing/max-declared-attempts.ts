/**
 * The most attempts one step may declare: the first and a hundred retries, what
 * the `retries` setting lets a person ask for. A safety bound, not a limit on
 * the work: a document is anybody's to write, so a Flow declaring more is
 * refused where it is saved, imported or authored
 * (`flows/executable/validation/retry.ts`), and a stored one is held to it where
 * it is read (`engine/automation/retry-policy.ts`).
 */
export const AUTOMATION_STUDIO_MAX_DECLARED_NODE_ATTEMPTS = 101;
