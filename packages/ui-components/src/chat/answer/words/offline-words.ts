// What the offline engine did in a run, in plain words: its verdict and counts, or why it did not run.

import type { ChatTaskOutcome } from "../../ports/index.ts";

/** One line for `offline`, or none when it ran and said nothing. */
export function offlineWords(offline: NonNullable<ChatTaskOutcome["offline"]>): string | undefined {
  if (!offline.ran) return offline.note === undefined ? "The offline check did not run." : `The offline check did not run: ${offline.note}`;
  const counts = `${offline.passed} passed, ${offline.failed} failed, ${offline.notCovered} not covered`;
  const lead = offline.verdict === undefined ? "Checked offline against the saved recordings" : `Checked offline: ${offline.verdict}`;
  return `${lead} (${counts}).${offline.note === undefined ? "" : ` ${offline.note}`}`;
}
