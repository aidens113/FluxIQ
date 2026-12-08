import { BackupError } from "../../../platform/backup/index.ts";
import { claimFluxIQDataRoot, FluxIQDataRootHeldError, type ClaimFluxIQDataRootOptions, type FluxIQDataRootClaim } from "../../data-root-owner/index.ts";

/** Tests only: claim options passed through (a shorter lease, another identity). */
export type HoldDataRootOptions = Omit<ClaimFluxIQDataRootOptions, "role" | "onWaiting">;

/**
 * Holds the data root for one offline command, as a server holds it, so the
 * command never reads or writes data a running server keeps its own live
 * view of. A root a server serves is refused as `backup.root_in_use`, naming
 * the server and what to do.
 */
export async function holdDataRoot(rootDir: string, role: string, stderr: (text: string) => void, options: HoldDataRootOptions = {}): Promise<FluxIQDataRootClaim> {
  try {
    return await claimFluxIQDataRoot(rootDir, {
      ...options,
      role,
      onWaiting: (owner, waitMs) => stderr(`Checking whether ${owner ? `${owner.role} (process ${owner.pid} on ${owner.hostname})` : "the server recorded for this data root"} is still running (up to ${Math.round(waitMs / 1000)} seconds)...\n`)
    });
  } catch (error) {
    if (!(error instanceof FluxIQDataRootHeldError)) throw error;
    throw new BackupError("backup.root_in_use", `${error.message}\n${role} reads the data files directly, so it runs only while no server serves them.`, { cause: error });
  }
}
