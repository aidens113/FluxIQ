import { rm } from "node:fs/promises";
import path from "node:path";
import sqlite3 from "sqlite3";
import { withSQLiteLockRetry } from "../../framework/persistence/repository/locking/index.ts";
import { BackupError } from "./backup-error.ts";

/**
 * Copies one SQLite database to `target` (which must not exist) with
 * `VACUUM INTO`: SQLite reads the database inside one read transaction, so
 * the copy is the committed state at one moment, its write-ahead log
 * included, whether or not a server is writing it meanwhile. The source is
 * opened read-only and is never changed. A database briefly locked by a
 * writer is retried on the event loop, as every repository does.
 */
export async function snapshotSqliteDatabase(source: string, target: string, subject: string): Promise<void> {
  try {
    await withSQLiteLockRetry(async () => {
      await rm(target, { force: true });
      await vacuumInto(source, target);
    });
  } catch (error) {
    await rm(target, { force: true });
    const reason = error instanceof Error && "code" in error ? String(error.code) : "an unexpected error";
    throw new BackupError("backup.sqlite_snapshot_failed", `SQLite could not copy the database ${subject} (${reason}).`, { cause: error });
  }
}

async function vacuumInto(source: string, target: string): Promise<void> {
  const connection = await new Promise<sqlite3.Database>((resolve, reject) => {
    const opened = new sqlite3.Database(path.toNamespacedPath(source), sqlite3.OPEN_READONLY, (error) => {
      if (error) reject(error);
      else resolve(opened);
    });
  });
  try {
    await new Promise<void>((resolve, reject) => {
      connection.run("VACUUM INTO ?", [target], (error) => {
        if (error) reject(error);
        else resolve();
      });
    });
  } finally {
    await new Promise<void>((resolve, reject) => {
      connection.close((error) => {
        if (error) reject(error);
        else resolve();
      });
    });
  }
}
