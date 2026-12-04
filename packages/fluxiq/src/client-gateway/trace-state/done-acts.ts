// The recorded acts a run has done, and whether they are an entry's: the acts that had
// succeeded before a recorded call are the first so many of the recording's acts, so a run's
// are the same when it has done as many and none later.

import type { ClientGatewayTraceStateEntry, ClientGatewayTraceStateSkippedActs } from "./types.ts";

export class ClientGatewayTraceStateDoneActs {
  private readonly ranks = new Set<number>();
  private readonly ofSibling = new Map<string, number>();
  /** The latest done act, and the latest one that is no sibling of it. */
  private latest: { readonly rank: number; readonly siblingKey: string } | undefined;
  private latestOther = -1;

  constructor(private readonly skipped: ClientGatewayTraceStateSkippedActs) {}

  /** How many are done: a run only ever adds to them, so this says which they are within one run. */
  get count(): number {
    return this.ranks.size;
  }

  add(rank: number, siblingKey: string): void {
    if (this.ranks.has(rank)) return;
    this.ranks.add(rank);
    this.ofSibling.set(siblingKey, (this.ofSibling.get(siblingKey) ?? 0) + 1);
    const { latest } = this;
    if (latest === undefined || rank > latest.rank) {
      if (latest !== undefined && latest.siblingKey !== siblingKey) this.latestOther = latest.rank;
      this.latest = { rank, siblingKey };
    } else if (latest.siblingKey !== siblingKey && rank > this.latestOther) this.latestOther = rank;
  }

  /** Whether an entry's acts done are this run's: exactly, or under `tolerate`, as far as this run went and past it. */
  areThoseOf(entry: ClientGatewayTraceStateEntry): boolean {
    if ((this.latest?.rank ?? -1) >= entry.actsBefore) return false;
    return this.skipped === "tolerate" || this.ranks.size === entry.actsBefore;
  }

  /** `areThoseOf` for an act, whose siblings may land in any order: the other rows of its list do not say whose turn it is. */
  areThoseOfApartFromSiblings(entry: ClientGatewayTraceStateEntry): boolean {
    const latest = this.latest?.siblingKey === entry.siblingKey ? this.latestOther : this.latest?.rank ?? -1;
    if (latest >= entry.actsBefore) return false;
    return this.skipped === "tolerate" || this.ranks.size - (this.ofSibling.get(entry.siblingKey) ?? 0) === entry.actsBefore - entry.siblingsBefore;
  }

  /** The recorded acts in an entry's state that this run has not done. */
  missingOf(entry: ClientGatewayTraceStateEntry): number {
    if ((this.latest?.rank ?? -1) < entry.actsBefore) return entry.actsBefore - this.ranks.size;
    let done = 0;
    for (const rank of this.ranks) if (rank < entry.actsBefore) done += 1;
    return entry.actsBefore - done;
  }
}
