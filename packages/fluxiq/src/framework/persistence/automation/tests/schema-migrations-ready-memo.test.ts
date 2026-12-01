// @fluxiq-test-group real-sql
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AutomationStudioProjectDatabasePool, type AutomationStudioProjectDatabase } from "../project/index.ts";
import { AutomationStudioSchemaMigrationRunner, type AutomationStudioSchemaMigration } from "../schema-migrations.ts";

// The runner remembers, per open connection, a migration set it has already
// checked. These cases pin when that memo is used and when the full check runs.
let rootDir = "";
const initial: readonly AutomationStudioSchemaMigration[] = [{ id: "0001_initial", statements: ["create table if not exists widgets (id text primary key)"] }];
const extended: readonly AutomationStudioSchemaMigration[] = [...initial, { id: "0002_labels", statements: ["create table if not exists labels (id text primary key)"] }];

const migrate = (database: AutomationStudioProjectDatabase, migrations = initial) => new AutomationStudioSchemaMigrationRunner({ database, migrations }).migrate();
// A ledger edit is data, not schema: it moves no cookie, so only a full check notices it.
const forgetLedger = (database: AutomationStudioProjectDatabase) => database.run("delete from automation_schema_migrations where migration_id = '0001_initial'");

describe("AutomationStudioSchemaMigrationRunner ready memo", () => {
  beforeEach(async () => {
    rootDir = await mkdtemp(path.join(os.tmpdir(), "automation-studio-migration-memo-test-"));
  });
  afterEach(async () => rm(rootDir, { recursive: true, force: true }));

  it("skips the full check on a connection that already checked the set, and runs it on a new connection", async () => {
    const pool = new AutomationStudioProjectDatabasePool({ rootDir });
    const lease = await pool.acquire("project.memo");
    await migrate(lease.database);
    await expect(migrate(lease.database)).resolves.toEqual({ applied: [], skipped: ["0001_initial"], backupCreated: false, status: "ready" });
    await forgetLedger(lease.database);
    // Same connection: the memo answers, so the edited ledger goes unread.
    await expect(migrate(lease.database)).resolves.toMatchObject({ applied: [] });
    await lease.release();

    // The last release closed the connection; the next one checks in full.
    const reopened = await pool.acquire("project.memo");
    expect(reopened.database).not.toBe(lease.database);
    await expect(migrate(reopened.database)).resolves.toMatchObject({ applied: ["0001_initial"] });
    await reopened.release();
    await pool.closeAll();
  });

  it("checks a ready project in full on a new connection with reads alone", async () => {
    const pool = new AutomationStudioProjectDatabasePool({ rootDir });
    const first = await pool.acquire("project.read-only");
    await migrate(first.database);
    await first.release();
    // Another connection holds the write lock; the checker's short busy timeout makes any write it tries fail.
    const writers = new AutomationStudioProjectDatabasePool({ rootDir });
    const readers = new AutomationStudioProjectDatabasePool({ rootDir, busyTimeoutMs: 100 });
    const writer = await writers.acquire("project.read-only");
    try {
      const before = await writer.database.get("select status, updated_at_ms as updatedAt from automation_schema_state");
      await writer.database.run("begin immediate");
      const reader = await readers.acquire("project.read-only");
      try {
        await expect(migrate(reader.database)).resolves.toEqual({ applied: [], skipped: ["0001_initial"], backupCreated: false, status: "ready" });
      } finally {
        await writer.database.run("rollback");
        await reader.release();
      }
      await expect(writer.database.get("select status, updated_at_ms as updatedAt from automation_schema_state")).resolves.toEqual(before);
    } finally {
      await writer.release();
      await pool.closeAll();
      await writers.closeAll();
      await readers.closeAll();
    }
  });

  it("checks again after another connection changes the schema", async () => {
    const mine = new AutomationStudioProjectDatabasePool({ rootDir });
    const theirs = new AutomationStudioProjectDatabasePool({ rootDir });
    const lease = await mine.acquire("project.other-writer");
    const other = await theirs.acquire("project.other-writer");
    await migrate(lease.database);
    await forgetLedger(lease.database);
    await migrate(other.database, extended);
    // The other connection's DDL moved the schema cookie, so this one re-reads the ledger.
    await expect(migrate(lease.database)).resolves.toMatchObject({ applied: [], skipped: ["0001_initial"] });
    await expect(lease.database.get("select migration_id from automation_schema_migrations where migration_id = '0001_initial'")).resolves.toEqual({ migration_id: "0001_initial" });
    await lease.release(); await other.release();
    await mine.closeAll(); await theirs.closeAll();
  });

  it("checks in full while another connection holds the migration lock, and leaves that lock alone", async () => {
    const mine = new AutomationStudioProjectDatabasePool({ rootDir });
    const theirs = new AutomationStudioProjectDatabasePool({ rootDir });
    const lease = await mine.acquire("project.locked");
    const other = await theirs.acquire("project.locked");
    await migrate(lease.database);
    const now = Date.now();
    await other.database.run("update automation_schema_state set status = 'migrating', lock_token = 'other', lock_acquired_at_ms = ?, updated_at_ms = ? where singleton = 1", [now, now]);
    // Its set is all applied, so it is ready to use: it neither fails on nor takes the other's lock.
    await expect(migrate(lease.database)).resolves.toEqual({ applied: [], skipped: ["0001_initial"], backupCreated: false, status: "ready" });
    await expect(lease.database.get("select status, lock_token as lockToken from automation_schema_state")).resolves.toEqual({ status: "migrating", lockToken: "other" });
    // Not remembered while held: a set with something to apply waits for the holder, never answered from the memo.
    await forgetLedger(lease.database);
    let settled = false;
    const waiting = migrate(lease.database).finally(() => {
      settled = true;
    });
    await delay(150);
    expect(settled).toBe(false);
    await other.database.run("update automation_schema_state set status = 'ready', lock_token = null, lock_acquired_at_ms = null where singleton = 1");
    await expect(waiting).resolves.toMatchObject({ applied: ["0001_initial"], status: "ready" });
    await lease.release(); await other.release();
    await mine.closeAll(); await theirs.closeAll();
  });

  it("checks again after this connection applies another set, and keeps sets apart", async () => {
    const pool = new AutomationStudioProjectDatabasePool({ rootDir });
    const lease = await pool.acquire("project.sets");
    await migrate(lease.database);
    await forgetLedger(lease.database);
    // A set never checked on this connection runs in full and re-applies the forgotten entry.
    await expect(migrate(lease.database, extended)).resolves.toMatchObject({ applied: ["0001_initial", "0002_labels"] });
    await forgetLedger(lease.database);
    // Its DDL moved the cookie, so the first set's memo is no longer trusted.
    await expect(migrate(lease.database)).resolves.toMatchObject({ applied: ["0001_initial"] });
    await lease.release();
    await pool.closeAll();
  });
});
