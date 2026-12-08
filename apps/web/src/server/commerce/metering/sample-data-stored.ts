import type { CommerceUsageEvent, CommerceUsageLedger } from "fluxiq/platform";
import { bucketOverlaps } from "./bucket-overlaps";

type Options = {
  ledger: CommerceUsageLedger;
  dataBytes: (workspaceId: string) => Promise<number>;
  workspaces: () => Promise<Array<{ accountId: string; workspaceId: string }>>;
  intervalMs: number;
  priceVersion: string;
};

/**
 * Meters data stored: each workspace's bytes, read now, are credited in byte-ms
 * between two readings that both succeeded, spread over aligned intervals,
 * and an interval is appended once it has closed. The event id is the
 * workspace and the interval's start, so a retry, a restart or a second
 * sampler never bills an interval twice; one already in the ledger stands as
 * it was. After a restart the first reading starts the count, so a restart
 * loses at most the interval it fell in. Answers every failure it met, after
 * doing all the rest.
 */
export function createDataStoredSampler(options: Options): { observe(nowMs: number): Promise<unknown[]> } {
  const { ledger, intervalMs } = options;
  const lastStored = new Map<string, number>();
  const pending = new Map<string, CommerceUsageEvent>();

  return {
    async observe(nowMs) {
      const errors: unknown[] = [];
      const workspaces = await options.workspaces();
      const listed = new Set<string>();
      for (const { accountId, workspaceId } of workspaces) {
        listed.add(workspaceId);
        try {
          const bytes = await options.dataBytes(workspaceId);
          if (!Number.isFinite(bytes) || bytes < 0) throw new TypeError("dataBytes answered something that is not a size");
          const since = lastStored.get(workspaceId);
          if (since !== undefined && bytes > 0) {
            for (const { startMs, overlapMs } of bucketOverlaps(since, nowMs, intervalMs)) {
              const eventId = `storage:${workspaceId}:${startMs}`;
              const held = pending.get(eventId);
              if (held !== undefined) held.quantity += bytes * overlapMs;
              else pending.set(eventId, {
                eventId, accountId, workspaceId, environmentId: null, runId: null, meter: "storage", unit: "byte-ms", quantity: bytes * overlapMs,
                intervalStartMs: startMs, intervalEndMs: startMs + intervalMs, priceVersion: options.priceVersion, source: "sampler", poolId: null, poolOwner: "none", chargeable: false
              });
            }
          }
          lastStored.set(workspaceId, nowMs);
        } catch (error) {
          // The span until the next good reading is unobserved, so it is not credited.
          lastStored.delete(workspaceId);
          errors.push(error);
        }
      }
      for (const workspaceId of [...lastStored.keys()]) if (!listed.has(workspaceId)) lastStored.delete(workspaceId);

      for (const [eventId, held] of [...pending]) {
        if (held.intervalEndMs > nowMs) continue;
        try {
          // An interval already recorded (an earlier process, a retry) stands as it was.
          if (await ledger.get(eventId) === null) await ledger.append(held);
          pending.delete(eventId);
        } catch (error) {
          errors.push(error);
        }
      }
      return errors;
    }
  };
}
