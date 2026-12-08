import type { CommerceUsageRunningTransition } from "./transition.ts";

/**
 * Port: the running and stopped changes of dedicated environments, oldest
 * first. `cursor` is opaque; passing it back as `afterCursor` answers only
 * what came after it, and an `afterCursor` the source does not know (a
 * restarted source) answers everything it has, so nothing is skipped.
 */
export interface CommerceUsageRunningTransitions {
  list(query: { afterCursor: string | null }): Promise<{ cursor: string | null; transitions: CommerceUsageRunningTransition[] }>;
}
