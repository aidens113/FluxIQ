import { createHash, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { AutomationStudioProjectDatabase, AutomationStudioSqlExecutor } from "./project/index.ts";

export type AutomationStudioSchemaMigration = {
  id: string;
  statements: readonly string[];
};

export type AutomationStudioSchemaBackupContext = {
  projectId: string;
  databasePath: string;
  pendingMigrationIds: string[];
};

export type AutomationStudioSchemaMigrationRunnerOptions = {
  database: AutomationStudioProjectDatabase;
  migrations: readonly AutomationStudioSchemaMigration[];
  backup?: (context: AutomationStudioSchemaBackupContext) => Promise<void>;
  lockTimeoutMs?: number;
  now?: () => number;
  createLockToken?: () => string;
};

export type AutomationStudioSchemaMigrationResult = {
  applied: string[];
  skipped: string[];
  backupCreated: boolean;
  status: "ready";
};

export type AutomationStudioSchemaState = {
  status: "ready" | "migrating" | "failed";
  lockToken: string | null;
  lockAcquiredAt: number | null;
  failureMessage: string | null;
  updatedAt: number;
};

type MigrationRow = { migrationId: string; checksum: string };

const LIFECYCLE_SCHEMA = [
  `create table if not exists automation_schema_migrations (
    migration_id text primary key,
    checksum text not null,
    applied_at_ms integer not null
  )`,
  `create table if not exists automation_schema_state (
    singleton integer primary key check (singleton = 1),
    status text not null check (status in ('ready', 'migrating', 'failed')),
    lock_token text,
    lock_acquired_at_ms integer,
    failure_message text,
    updated_at_ms integer not null
  )`
] as const;

const migrationQueues = new Map<string, Promise<void>>();
/** How often a runner waiting on another's lock reads the state again. It only paces the reads: the wait ends when the lock does. */
const LOCK_POLL_MS = 50;

/**
 * Per open connection, the migration sets already checked as applied and ready,
 * each with the SQLite schema cookie read before that check. A later open of the
 * same set on the same connection then costs one probe instead of the full check;
 * see `isStillReady`. Keyed by the connection object, so a closed connection's
 * memo goes with it and a new connection always runs the full check once.
 */
const readyByConnection = new WeakMap<AutomationStudioProjectDatabase, Map<string, number>>();
const setFingerprints = new WeakMap<readonly AutomationStudioSchemaMigration[], string>();

const LIFECYCLE_TABLES = ["automation_schema_migrations", "automation_schema_state"] as const;
const LIFECYCLE_PROBE = `select count(*) as tables from sqlite_master where type = 'table' and name in (${LIFECYCLE_TABLES.map((name) => `'${name}'`).join(", ")})`;
const STATUS_READ = "select status from automation_schema_state where singleton = 1";

const READY_PROBE = `select status, (select schema_version from pragma_schema_version) as schemaVersion
  from automation_schema_state where singleton = 1`;

export class AutomationStudioSchemaMigrationRunner {
  private readonly database: AutomationStudioProjectDatabase;
  private readonly migrations: readonly AutomationStudioSchemaMigration[];
  private readonly backup?: AutomationStudioSchemaMigrationRunnerOptions["backup"];
  private readonly lockTimeoutMs: number;
  private readonly now: () => number;
  private readonly createLockToken: () => string;

  constructor(options: AutomationStudioSchemaMigrationRunnerOptions) {
    this.database = options.database;
    this.migrations = validateMigrations(options.migrations);
    this.backup = options.backup;
    this.lockTimeoutMs = Math.max(1_000, Math.trunc(options.lockTimeoutMs ?? 60_000));
    this.now = options.now ?? Date.now;
    this.createLockToken = options.createLockToken ?? randomUUID;
  }

  async migrate(): Promise<AutomationStudioSchemaMigrationResult> {
    const queueKey = this.database.filePath;
    const previous = migrationQueues.get(queueKey) ?? Promise.resolve();
    const operation = previous.catch(() => undefined).then(() => this.migrateExclusive());
    const settled = operation.then(() => undefined, () => undefined);
    migrationQueues.set(queueKey, settled);
    void settled.then(() => {
      if (migrationQueues.get(queueKey) === settled) migrationQueues.delete(queueKey);
    });
    return operation;
  }

  private async migrateExclusive(): Promise<AutomationStudioSchemaMigrationResult> {
    const fingerprint = migrationSetFingerprint(this.migrations);
    if (await this.isStillReady(fingerprint)) {
      return { applied: [], skipped: this.migrations.map((migration) => migration.id), backupCreated: false, status: "ready" };
    }
    readyByConnection.get(this.database)?.delete(fingerprint);
    const status = await this.lifecycleStatus();
    // The cookie is read in the same statement as the ledger: any schema change
    // after that read, by this connection or another process, moves it and
    // forces a full check on the next open.
    const appliedRows = await this.database.all<MigrationRow & { schemaVersion: number }>(
      "select migration_id as migrationId, checksum, (select schema_version from pragma_schema_version) as schemaVersion from automation_schema_migrations order by migration_id"
    );
    const appliedById = new Map(appliedRows.map((row) => [row.migrationId, row.checksum]));
    const skipped: string[] = [];
    const pending: AutomationStudioSchemaMigration[] = [];
    for (const migration of this.migrations) {
      const checksum = automationStudioMigrationChecksum(migration);
      const existing = appliedById.get(migration.id);
      if (existing === undefined) pending.push(migration);
      else if (existing === checksum) skipped.push(migration.id);
      else {
        const error = new Error(`Automation Studio migration ${migration.id} checksum does not match its applied ledger entry.`);
        await this.recordFailure(error);
        throw error;
      }
    }
    if (!pending.length) {
      // Every migration of this set is committed, each with its ledger row in one transaction, so the
      // set is usable whatever another runner is doing: a runner with nothing to apply never contends
      // for, or fails on, a lock it does not hold. One store opening a project while another migrates
      // it (another process, or another copy of this module, whose queue this one cannot see) gets its
      // tables, and the holder keeps its lock. Only an unheld state is marked ready and remembered.
      // A state already ready is left as it is, so the first open of a new connection on a ready
      // project writes nothing: an open that only reads (a review page) stays a read (t1121).
      // An empty ledger here means an empty set, which there is nothing to remember for.
      if ((status === "ready" || await this.markReadyUnlessHeld()) && appliedRows[0]) this.rememberReady(fingerprint, appliedRows[0].schemaVersion);
      return { applied: [], skipped, backupCreated: false, status: "ready" };
    }

    const lockToken = this.createLockToken();
    if (!await this.acquireLock(lockToken)) {
      // Another runner holds the lock and is migrating this project now -- on a new project, usually
      // these very migrations (another process, or another copy of this module, whose queue this one
      // cannot see). Wait for it to finish, or for its lock to go stale by the lock's own rule, then
      // check the ledger again: the open gets its tables instead of an error.
      await this.waitWhileLockedByAnother();
      return await this.migrateExclusive();
    }
    let backupCreated = false;
    const applied: string[] = [];
    try {
      if (this.backup) {
        await this.backup({ projectId: this.database.projectId, databasePath: this.database.filePath, pendingMigrationIds: pending.map((migration) => migration.id) });
        backupCreated = true;
      }
      for (const migration of pending) {
        await this.database.transaction(async (sql) => {
          await runStatements(sql, migration.statements);
          await sql.run(
            "insert into automation_schema_migrations (migration_id, checksum, applied_at_ms) values (?, ?, ?)",
            [migration.id, automationStudioMigrationChecksum(migration), this.now()]
          );
        });
        applied.push(migration.id);
      }
      await this.markReady(lockToken);
      return { applied, skipped, backupCreated, status: "ready" };
    } catch (error) {
      await this.recordFailure(error, lockToken);
      throw error;
    }
  }

  /**
   * Whether this connection already checked this exact migration set and nothing
   * that could change the answer has happened since: the schema cookie is the one
   * read before that check (any DDL, from any connection or process, moves it, so
   * a migration elsewhere or a restore forces the full check), and the state row
   * still says ready (a lock taken or a failure recorded by anyone forces it too,
   * so a concurrent migration is waited for exactly as on a first open).
   */
  private async isStillReady(fingerprint: string): Promise<boolean> {
    const schemaVersion = readyByConnection.get(this.database)?.get(fingerprint);
    if (schemaVersion === undefined) return false;
    const row = await this.database.get<{ status: AutomationStudioSchemaState["status"]; schemaVersion: number }>(READY_PROBE);
    return row?.status === "ready" && row.schemaVersion === schemaVersion;
  }

  private rememberReady(fingerprint: string, schemaVersion: number): void {
    let ready = readyByConnection.get(this.database);
    if (!ready) readyByConnection.set(this.database, ready = new Map());
    ready.set(fingerprint, schemaVersion);
  }

  async state(): Promise<AutomationStudioSchemaState> {
    await this.ensureLifecycleSchema();
    const row = await this.database.get<{
      status: AutomationStudioSchemaState["status"];
      lockToken: string | null;
      lockAcquiredAt: number | null;
      failureMessage: string | null;
      updatedAt: number;
    }>(`select status, lock_token as lockToken, lock_acquired_at_ms as lockAcquiredAt,
      failure_message as failureMessage, updated_at_ms as updatedAt
      from automation_schema_state where singleton = 1`);
    if (!row) throw new Error("Automation Studio schema state is unavailable.");
    return row;
  }

  /**
   * The state's status, creating the lifecycle tables and seed row only when they are missing.
   * `ensureLifecycleSchema`'s insert takes SQLite's write lock even when it inserts nothing, so a
   * project that has them is checked with reads alone (t1121: every review page paid it).
   */
  private async lifecycleStatus(): Promise<AutomationStudioSchemaState["status"]> {
    const present = await this.database.get<{ tables: number }>(LIFECYCLE_PROBE);
    if (present?.tables === LIFECYCLE_TABLES.length) {
      const row = await this.database.get<{ status: AutomationStudioSchemaState["status"] }>(STATUS_READ);
      if (row) return row.status;
    }
    await this.ensureLifecycleSchema();
    const row = await this.database.get<{ status: AutomationStudioSchemaState["status"] }>(STATUS_READ);
    if (!row) throw new Error("Automation Studio schema state is unavailable.");
    return row.status;
  }

  private async ensureLifecycleSchema(): Promise<void> {
    // The seed row rides in the same script, its time inlined as an integer, so
    // the whole lifecycle setup is one round trip.
    await this.database.execute((sql) => runStatements(sql, [
      ...LIFECYCLE_SCHEMA,
      `insert into automation_schema_state (singleton, status, lock_token, lock_acquired_at_ms, failure_message, updated_at_ms) values (1, 'ready', null, null, null, ${Math.trunc(this.now())}) on conflict(singleton) do nothing`
    ]));
  }

  /** Takes the lock; false while another runner holds it live, by the same rule as the takeover below. */
  private async acquireLock(lockToken: string): Promise<boolean> {
    const now = this.now();
    const staleBefore = now - this.lockTimeoutMs;
    return await this.database.transaction(async (sql) => {
      if (this.heldByAnother(await readState(sql), now)) return false;
      const result = await sql.run(
        `update automation_schema_state set status = 'migrating', lock_token = ?, lock_acquired_at_ms = ?, failure_message = null, updated_at_ms = ?
         where singleton = 1 and (status != 'migrating' or lock_acquired_at_ms is null or lock_acquired_at_ms <= ?)`,
        [lockToken, now, now, staleBefore]
      );
      if (result.changes !== 1) throw new Error(`Automation Studio schema migration lock could not be acquired for project ${this.database.projectId}.`);
      return true;
    });
  }

  /**
   * Whether a live lock is held: migrating, with a token, taken after the stale line. Exactly the
   * complement of the takeover `acquireLock` makes, so a lock is either waited on or taken over.
   */
  private heldByAnother(state: AutomationStudioSchemaState, now: number): boolean {
    return state.status === "migrating" && state.lockToken !== null && state.lockAcquiredAt !== null && state.lockAcquiredAt > now - this.lockTimeoutMs;
  }

  /** Returns once no live lock is held: its runner finished (ready or failed) or its lock went stale. */
  private async waitWhileLockedByAnother(): Promise<void> {
    while (this.heldByAnother(await this.state(), this.now())) await delay(LOCK_POLL_MS);
  }

  /** Releases this runner's own lock as ready; a lock taken over meanwhile is reported, never overwritten. */
  private async markReady(lockToken: string): Promise<void> {
    const result = await this.database.run(
      "update automation_schema_state set status = 'ready', lock_token = null, lock_acquired_at_ms = null, failure_message = null, updated_at_ms = ? where singleton = 1 and lock_token = ?",
      [this.now(), lockToken]
    );
    if (result.changes !== 1) throw new Error(`Automation Studio schema migration lock was lost for project ${this.database.projectId}.`);
  }

  /**
   * Marks the state ready (clearing an earlier failure) unless another runner holds the lock, which
   * is left as it is. Whether the state is ready now: false only while someone else is migrating.
   */
  private async markReadyUnlessHeld(): Promise<boolean> {
    const result = await this.database.run(
      "update automation_schema_state set status = 'ready', lock_token = null, lock_acquired_at_ms = null, failure_message = null, updated_at_ms = ? where singleton = 1 and status != 'migrating'",
      [this.now()]
    );
    return result.changes === 1;
  }

  private async recordFailure(error: unknown, lockToken?: string): Promise<void> {
    await this.ensureLifecycleSchema();
    const message = error instanceof Error ? error.message.slice(0, 2_000) : String(error).slice(0, 2_000);
    const lockClause = lockToken ? " and lock_token = ?" : " and status != 'migrating'";
    const params: unknown[] = [message, this.now(), ...(lockToken ? [lockToken] : [])];
    await this.database.run(
      `update automation_schema_state set status = 'failed', lock_token = null, lock_acquired_at_ms = null, failure_message = ?, updated_at_ms = ? where singleton = 1${lockClause}`,
      params
    );
  }
}

/** The set's IDs and checksums in order, computed once per set array. */
function migrationSetFingerprint(migrations: readonly AutomationStudioSchemaMigration[]): string {
  const cached = setFingerprints.get(migrations);
  if (cached !== undefined) return cached;
  const fingerprint = migrations.map((migration) => `${migration.id}:${automationStudioMigrationChecksum(migration)}`).join("|");
  setFingerprints.set(migrations, fingerprint);
  return fingerprint;
}

export function automationStudioMigrationChecksum(migration: AutomationStudioSchemaMigration): string {
  return createHash("sha256").update(JSON.stringify({ id: migration.id, statements: migration.statements })).digest("hex");
}

/**
 * The statements, in order, as one script when the executor offers `exec`
 * (one SQLite round trip), otherwise one `run` each. Joined with a newline, ";" and a newline so a
 * trailing `--` comment cannot swallow the separator; an empty statement left
 * by a statement's own trailing ";" is a no-op to SQLite.
 */
async function runStatements(sql: AutomationStudioSqlExecutor, statements: readonly string[]): Promise<void> {
  if (sql.exec) {
    await sql.exec(statements.join("\n;\n"));
    return;
  }
  for (const statement of statements) await sql.run(statement);
}

async function readState(sql: AutomationStudioSqlExecutor): Promise<AutomationStudioSchemaState> {
  const row = await sql.get<{
    status: AutomationStudioSchemaState["status"];
    lockToken: string | null;
    lockAcquiredAt: number | null;
    failureMessage: string | null;
    updatedAt: number;
  }>(`select status, lock_token as lockToken, lock_acquired_at_ms as lockAcquiredAt,
    failure_message as failureMessage, updated_at_ms as updatedAt
    from automation_schema_state where singleton = 1`);
  if (!row) throw new Error("Automation Studio schema state is unavailable.");
  return row;
}

function validateMigrations(migrations: readonly AutomationStudioSchemaMigration[]): readonly AutomationStudioSchemaMigration[] {
  const ids = new Set<string>();
  let previous = "";
  for (const migration of migrations) {
    if (!/^[0-9]{4}_[a-z0-9_]+$/.test(migration.id)) throw new Error(`Invalid Automation Studio migration ID ${migration.id}.`);
    if (ids.has(migration.id) || migration.id <= previous) throw new Error("Automation Studio migrations must have unique, ascending IDs.");
    if (!migration.statements.length || migration.statements.some((statement) => !statement.trim())) throw new Error(`Automation Studio migration ${migration.id} has no executable statements.`);
    ids.add(migration.id);
    previous = migration.id;
  }
  return migrations;
}
