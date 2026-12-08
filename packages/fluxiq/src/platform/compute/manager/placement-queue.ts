/** What the queue needs of an entry. */
type Entry = { environmentId: string; workspaceId: string };

/**
 * Waiting starts (design section 7): first in, first out within a workspace, and round-robin across
 * workspaces, so one workspace's burst never keeps another's start waiting behind all of it. A round
 * offers each waiting workspace's oldest start once, the workspace served longest ago first and, among
 * those never served, the one whose start arrived first.
 */
export class ComputePlacementQueue<E extends Entry> {
  private readonly entries: { entry: E; seq: number }[] = [];
  private readonly lastTurn = new Map<string, number>();
  private seq = 0;
  private turns = 0;

  add(entry: E): void {
    if (this.has(entry.environmentId)) throw new TypeError(`Environment ${entry.environmentId} is already waiting.`);
    this.seq += 1;
    this.entries.push({ entry, seq: this.seq });
  }

  has(environmentId: string): boolean {
    return this.entries.some(({ entry }) => entry.environmentId === environmentId);
  }

  get(environmentId: string): E | undefined {
    return this.entries.find(({ entry }) => entry.environmentId === environmentId)?.entry;
  }

  remove(environmentId: string): E | undefined {
    const index = this.entries.findIndex(({ entry }) => entry.environmentId === environmentId);
    if (index < 0) return undefined;
    const [removed] = this.entries.splice(index, 1);
    return removed?.entry;
  }

  /** Every waiting start, oldest first. */
  list(): E[] {
    return this.entries.map(({ entry }) => entry);
  }

  get size(): number {
    return this.entries.length;
  }

  /** One round: each waiting workspace's oldest start, in turn order. */
  round(): E[] {
    const heads = new Map<string, { entry: E; seq: number }>();
    for (const item of this.entries) if (!heads.has(item.entry.workspaceId)) heads.set(item.entry.workspaceId, item);
    return [...heads.values()]
      .sort((a, b) => (this.lastTurn.get(a.entry.workspaceId) ?? 0) - (this.lastTurn.get(b.entry.workspaceId) ?? 0) || a.seq - b.seq)
      .map(({ entry }) => entry);
  }

  /** Records that `workspaceId` had its turn, so the next round offers it last. */
  served(workspaceId: string): void {
    this.turns += 1;
    this.lastTurn.set(workspaceId, this.turns);
  }
}
