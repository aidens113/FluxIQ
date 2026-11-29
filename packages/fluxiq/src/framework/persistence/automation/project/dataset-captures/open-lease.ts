import { AutomationStudioSchemaMigrationRunner } from "../../schema-migrations.ts";
import { AUTOMATION_STUDIO_PROJECT_ADMINISTRATION_MIGRATIONS } from "../administration.ts";
import type { AutomationStudioProjectDatabaseLease, AutomationStudioProjectDatabasePool } from "../database.ts";

/** Trusted services authorize the project before calling this persistence boundary. */
export async function openDatasetCaptureLease(input: { pool: AutomationStudioProjectDatabasePool | undefined; projectId: string }): Promise<AutomationStudioProjectDatabaseLease> {
  if (!input.pool) throw new Error("capture.storage_unavailable");
  let lease: AutomationStudioProjectDatabaseLease;
  try { lease = await input.pool.acquire(input.projectId); }
  catch { throw new Error("capture.storage_unavailable"); }
  try {
    await new AutomationStudioSchemaMigrationRunner({ database: lease.database, migrations: AUTOMATION_STUDIO_PROJECT_ADMINISTRATION_MIGRATIONS }).migrate();
    return lease;
  } catch {
    try { await lease.release(); } catch { /* best-effort: opening still fails; a secondary close failure cannot turn it into success. */ }
    throw new Error("capture.storage_unavailable");
  }
}
