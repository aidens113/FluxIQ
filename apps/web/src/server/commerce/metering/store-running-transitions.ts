import type { CommerceUsageRunningTransition, CommerceUsageRunningTransitions, EnvironmentRecord, EnvironmentStore } from "fluxiq/platform";

type Seen = { operationId: string; running: boolean; accountId: string; workspaceId: string; runs: number };

/**
 * The interim source of running changes: it reads the environment store (read
 * only) and reports each observed-state change it sees between two reads. The
 * store keeps only the latest state, so a change is stamped with the time it
 * was seen, not when it happened: poll often, and a quick start and stop
 * between two reads is not seen. The first read of an environment reports
 * the state it finds, so a restart repeats a known change, which the recorder
 * ignores, and never skips one.
 *
 * A transition id is `<environment>:<operation>:running|stopped`, the same on
 * any process that sees the same change. One operation that runs, stops
 * without an operation of its own (a crash) and runs again is counted from
 * the second run on as `...:running:<n>` within one process.
 *
 * The cursor is `<source start>.<count>`; a cursor from another start answers
 * everything. hosted-runs replaces this with the controller's own transitions.
 */
export function createStoreRunningTransitions(options: { store: Pick<EnvironmentStore, "listAll">; now?: () => number }): CommerceUsageRunningTransitions & { poll(): Promise<void> } {
  const now = options.now ?? Date.now;
  const epoch = String(now());
  const seen = new Map<string, Seen>();
  const log: CommerceUsageRunningTransition[] = [];

  function emit(record: Pick<EnvironmentRecord, "environmentId" | "accountId" | "workspaceId">, operationId: string, state: "running" | "stopped", suffix: string, atMs: number): void {
    log.push({ transitionId: `${record.environmentId}:${operationId}:${state}${suffix}`, environmentId: record.environmentId, accountId: record.accountId, workspaceId: record.workspaceId, state, atMs });
  }

  async function poll(): Promise<void> {
    const atMs = now();
    const present = new Set<string>();
    for (const record of await options.store.listAll()) {
      present.add(record.environmentId);
      const running = record.observed === "running";
      const before = seen.get(record.environmentId);
      if (before === undefined || before.operationId !== record.operationId || before.running !== running) {
        const runs = running ? (before !== undefined && before.operationId === record.operationId ? before.runs + 1 : 1) : (before?.runs ?? 0);
        emit(record, record.operationId, running ? "running" : "stopped", running && runs > 1 ? `:${runs}` : "", atMs);
        seen.set(record.environmentId, { operationId: record.operationId, running, accountId: record.accountId, workspaceId: record.workspaceId, runs });
      }
    }
    // A record purged while it was running has stopped.
    for (const [environmentId, before] of [...seen]) {
      if (present.has(environmentId)) continue;
      if (before.running) emit({ environmentId, accountId: before.accountId, workspaceId: before.workspaceId }, before.operationId, "stopped", "", atMs);
      seen.delete(environmentId);
    }
  }

  return {
    poll,
    async list({ afterCursor }) {
      await poll();
      const [from, count] = afterCursor === null ? [epoch, "0"] : afterCursor.split(".");
      const after = from === epoch ? Number(count) : 0;
      return { cursor: `${epoch}.${log.length}`, transitions: log.slice(Number.isSafeInteger(after) ? after : 0) };
    }
  };
}
