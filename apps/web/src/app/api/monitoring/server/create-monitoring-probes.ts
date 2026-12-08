import { readFile, stat, statfs } from "node:fs/promises";
import path from "node:path";
import { fluxIQDataRootOwnerFile } from "fluxiq/server";
import { parseBackupStatus, type MonitoringProbes } from "../../../../server/readiness";

/**
 * The probes with a real source today: the owner heartbeat (the owner file's modification time),
 * the FluxIQ root's free space and the backup worker's status file. Environment transitions (the
 * store does not expose a record's update time), queue age (no queue source), enrolled clients'
 * heartbeats and orphaned paid resources (no VM driver yet) answer "not configured" until their
 * source is wired; `overrides` is where that wiring goes.
 */
export function createMonitoringProbes(input: { fluxiqDir: string; overrides?: Partial<MonitoringProbes> }): MonitoringProbes {
  const { fluxiqDir } = input;
  const real: MonitoringProbes = {
    environmentTransitions: async () => null,
    oldestWaitingSinceMs: async () => undefined,
    heartbeats: async () => {
      let ownerRenewedAtMs: number | null = null;
      try {
        ownerRenewedAtMs = (await stat(fluxIQDataRootOwnerFile(path.dirname(fluxiqDir), path.basename(fluxiqDir)))).mtimeMs;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
      return { ownerRenewedAtMs, clientLastSeenAtMs: null };
    },
    diskSpace: async () => {
      const space = await statfs(fluxiqDir);
      return { freeBytes: Number(space.bavail) * Number(space.bsize), totalBytes: Number(space.blocks) * Number(space.bsize) };
    },
    backupStatus: async () => {
      try {
        return parseBackupStatus(await readFile(path.join(fluxiqDir, "platform", "backup", "status.json"), "utf8"));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return { kind: "missing" };
        return { kind: "unreadable" };
      }
    },
    findOrphans: async () => null
  };
  return { ...real, ...input.overrides };
}
