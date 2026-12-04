import type { AutomationStudioFailureRecord } from "@fluxiq/contracts/automation";

/**
 * One attempt of an environment call: what it came to, and, where it failed,
 * the record Core's retry rule reads. A failure with no record is not tried
 * again. `ready` is what the next attempt waits on when the failure is the
 * client's view not standing as the call needs it: true once it does.
 */
export type EnvironmentCallAttempt<Came> = { came: Came; ok: boolean; failure?: AutomationStudioFailureRecord; ready?: () => boolean };
