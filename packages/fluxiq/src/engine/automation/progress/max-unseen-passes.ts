/**
 * Passes of one loop an author's number may ask for where nothing shows they get
 * anywhere. A safety bound on the number itself, which is anybody's to write: up
 * to it each such pass is taken as asked for, and past it one is no progress. A
 * pass that stores a new row or reaches a new state is never counted, so it ends
 * no loop that can be seen to get somewhere.
 */
export const AUTOMATION_STUDIO_MAX_UNSEEN_PASSES = 1_000;
