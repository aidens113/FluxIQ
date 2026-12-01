// How many times one result check is asked when its call did not come back for a temporary reason. The
// verification that asked those checks after a finished run went with `runRuntimeSession`, its only caller
// (t1114 B8b); the check's deadline (`./deadline.ts`) still bounds a check by this count.

/**
 * How many times one check is asked when its call did not come back for a
 * temporary reason: the first ask, and once more. An ask whose reply arrived
 * and could not be read is not counted (t979): such a check is asked again
 * until a reply is read, bounded by the purse, the run's budget and the
 * deadline.
 */
export const AUTOMATION_STUDIO_RESULT_VERIFICATION_ASKS_PER_CHECK = 2;
