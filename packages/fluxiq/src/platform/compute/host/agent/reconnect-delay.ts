/** The first wait after a lost connection, and the longest any wait grows to (design section 3). */
const FIRST_WAIT_MS = 1000;
const LONGEST_WAIT_MS = 60_000;

/**
 * Exponential backoff with full jitter: a random wait between zero and `1 s * 2^attempt`, never more
 * than 60 s. The agent reconnects forever; only the wait between tries grows.
 */
export function computeReconnectDelay(attempt: number, random: () => number = Math.random): number {
  // A large attempt makes the power Infinity, which the longest wait then replaces.
  const spreadMs = Math.min(LONGEST_WAIT_MS, FIRST_WAIT_MS * 2 ** attempt);
  return Math.floor(random() * spreadMs);
}
