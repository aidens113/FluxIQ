/** What a program is told on each wait while the server cannot be reached (t1131 finding 6). */
export type UnreachableNotice = {
  /** How long the server has been unreachable, in milliseconds, since the last event (or the start of the follow). */
  unreachableMs: number;
  /** How long until the next try, in milliseconds. */
  nextTryMs: number;
  /** How many tries have failed in a row. */
  failures: number;
  /** Why the last try failed, in words. */
  reason: string;
};
