// @fluxiq-test-group real-sql
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sqlite3 from "sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readBackupArchive, restoreBackup } from "../../restore/index.ts";
import { BackupError } from "../backup-error.ts";
import { createBackupKeyFile, readBackupKeyFile } from "../key-file.ts";
import { BACKUP_STATUS } from "../status.ts";
import { createBackup } from "../create-backup.ts";

// `createBackup` on a real data root: every database is copied through SQLite
// (its write-ahead log included), transient and serving files stay out, and
// each attempt is recorded in the status file monitoring reads.

let scratch: string;
let root: string;
let keyFile: string;
/** Writers left open, so their rows stay in the write-ahead log while a backup runs. */
let writers: sqlite3.Database[] = [];

beforeEach(async () => {
  scratch = await mkdtemp(path.join(os.tmpdir(), "fluxiq-create-backup-"));
  root = path.join(scratch, "data");
  keyFile = path.join(scratch, "backup.key");
  await createBackupKeyFile(keyFile);
});

afterEach(async () => {
  for (const db of writers) await new Promise<void>((resolve, reject) => db.close((error) => (error ? reject(error) : resolve())));
  writers = [];
  await rm(scratch, { recursive: true, force: true });
});

/**
 * Opens a database in WAL mode with checkpoints off and writes rows. The
 * connection stays open (closed after the test), because closing the last
 * connection checkpoints the log into the database and deletes it.
 */
async function walDatabase(file: string, rows: number): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const db = new sqlite3.Database(file);
  const run = (sql: string, params: unknown[] = []) => new Promise<void>((resolve, reject) => db.run(sql, params, (error) => (error ? reject(error) : resolve())));
  await run("pragma journal_mode = WAL");
  await run("pragma wal_autocheckpoint = 0");
  await run("create table items (id integer primary key, label text)");
  for (let index = 0; index < rows; index += 1) await run("insert into items (label) values (?)", [`row ${index}`]);
  writers.push(db);
}

async function countItems(file: string): Promise<number> {
  const db = new sqlite3.Database(file);
  try {
    return await new Promise<number>((resolve, reject) => db.get<{ count: number }>("select count(*) as count from items", (error, row) => (error ? reject(error) : resolve(row!.count))));
  } finally {
    await new Promise<void>((resolve) => db.close(() => resolve()));
  }
}

async function rootWithData(): Promise<void> {
  const state = path.join(root, ".fluxiq");
  await mkdir(path.join(state, "artifacts"), { recursive: true });
  await writeFile(path.join(state, "config.json"), "{\"version\":2}\n");
  await writeFile(path.join(state, "artifacts", "flow.json"), "{\"flow\":1}\n");
  await walDatabase(path.join(state, "global.sqlite"), 25);
  await writeFile(path.join(state, "global.sqlite-wal-note"), "not a sidecar\n");
  await mkdir(path.join(state, "cache", "streams"), { recursive: true });
  await writeFile(path.join(state, "cache", "streams", "s.bin"), "rebuildable");
  await mkdir(path.join(state, "tmp"), { recursive: true });
  await writeFile(path.join(state, "tmp", "t.bin"), "transient");
  await writeFile(path.join(root, ".fluxiq.owner"), "{}");
  await mkdir(path.join(root, "workspaces", "ws-a", ".fluxiq", "cache"), { recursive: true });
  await writeFile(path.join(root, "workspaces", "layout.json"), "{\"layoutVersion\":3}");
  await writeFile(path.join(root, "workspaces", "ws-a", ".fluxiq", "config.json"), "{}");
  await writeFile(path.join(root, "workspaces", "ws-a", ".fluxiq", "cache", "c.bin"), "rebuildable");
  await walDatabase(path.join(root, "workspaces", "ws-a", ".fluxiq", "global.sqlite"), 3);
}

describe("createBackup", () => {
  it("archives every durable file, copies databases through SQLite with their log, and records success", async () => {
    await rootWithData();
    expect(existsSync(path.join(root, ".fluxiq", "global.sqlite-wal"))).toBe(true);
    const out = path.join(scratch, "out", "backup.fxbk");
    await mkdir(path.dirname(out));
    const result = await createBackup({ rootDir: root, out, backupKeyFile: keyFile, live: false, now: () => new Date("2026-12-07T10:00:00.000Z") });
    expect(result).toMatchObject({ archive: out, consistency: "stopped", databases: 2, keyring: false });
    const key = await readBackupKeyFile(keyFile);
    const manifest = await readBackupArchive(out, key);
    key.fill(0);
    expect(manifest.entries.map((entry) => entry.path)).toEqual([
      ".fluxiq/artifacts/flow.json",
      ".fluxiq/config.json",
      ".fluxiq/global.sqlite",
      ".fluxiq/global.sqlite-wal-note",
      "workspaces/layout.json",
      "workspaces/ws-a/.fluxiq/config.json",
      "workspaces/ws-a/.fluxiq/global.sqlite"
    ]);
    expect(manifest.entries.filter((entry) => entry.sqlite).map((entry) => entry.path)).toEqual([".fluxiq/global.sqlite", "workspaces/ws-a/.fluxiq/global.sqlite"]);
    expect(await BACKUP_STATUS.read(root)).toEqual({ schema: 1, lastAttemptAt: "2026-12-07T10:00:00.000Z", lastSuccessAt: "2026-12-07T10:00:00.000Z", lastFailure: null });
    const archive = await readFile(out);
    expect(archive.includes(Buffer.from("row 24"))).toBe(false);
    expect(archive.includes(Buffer.from("flow.json"))).toBe(false);
    // Every row still in the log is in the copy.
    const restored = path.join(scratch, "restored");
    await restoreBackup({ archive: out, backupKeyFile: keyFile, rootDir: restored });
    expect(await countItems(path.join(restored, ".fluxiq", "global.sqlite"))).toBe(25);
    expect(await countItems(path.join(restored, "workspaces", "ws-a", ".fluxiq", "global.sqlite"))).toBe(3);
    // The staging copies are gone.
    expect(await readdir(path.dirname(out))).toEqual(["backup.fxbk"]);
  });

  it("refuses an archive inside the root or over an existing file, and records each failure's code", async () => {
    await rootWithData();
    await expect(createBackup({ rootDir: root, out: path.join(root, "inside.fxbk"), backupKeyFile: keyFile, live: false, now: () => new Date("2026-12-07T11:00:00.000Z") }))
      .rejects.toMatchObject({ code: "backup.out_inside_root" });
    expect(await BACKUP_STATUS.read(root)).toEqual({ schema: 1, lastAttemptAt: "2026-12-07T11:00:00.000Z", lastSuccessAt: null, lastFailure: { at: "2026-12-07T11:00:00.000Z", code: "backup.out_inside_root" } });
    const out = path.join(scratch, "taken.fxbk");
    await writeFile(out, "someone else's file");
    await expect(createBackup({ rootDir: root, out, backupKeyFile: keyFile, live: false })).rejects.toMatchObject({ code: "backup.out_exists" });
    expect(await readFile(out, "utf8")).toBe("someone else's file");
    await expect(createBackup({ rootDir: root, out: path.join(scratch, "x.fxbk"), backupKeyFile: path.join(scratch, "missing.key"), live: false, now: () => new Date("2026-12-07T12:00:00.000Z") }))
      .rejects.toMatchObject({ code: "backup.key_missing" });
    expect((await BACKUP_STATUS.read(root))?.lastFailure).toEqual({ at: "2026-12-07T12:00:00.000Z", code: "backup.key_missing" });
    const ok = await createBackup({ rootDir: root, out: path.join(scratch, "ok.fxbk"), backupKeyFile: keyFile, live: false, now: () => new Date("2026-12-07T13:00:00.000Z") });
    expect(ok.files).toBeGreaterThan(0);
    // A later success keeps the earlier failure, so monitoring sees both.
    expect(await BACKUP_STATUS.read(root)).toEqual({ schema: 1, lastAttemptAt: "2026-12-07T13:00:00.000Z", lastSuccessAt: "2026-12-07T13:00:00.000Z", lastFailure: { at: "2026-12-07T12:00:00.000Z", code: "backup.key_missing" } });
  });

  it("refuses a root that holds no FluxIQ data, without creating one", async () => {
    await expect(createBackup({ rootDir: root, out: path.join(scratch, "x.fxbk"), backupKeyFile: keyFile, live: false })).rejects.toSatisfy((error) => error instanceof BackupError && error.code === "backup.root_missing");
    expect(existsSync(root)).toBe(false);
  });

  it("carries a valid host keyring and refuses a file that is not one", async () => {
    await rootWithData();
    const keyring = path.join(scratch, "keyring.json");
    await writeFile(keyring, JSON.stringify({ version: 1, currentKeyId: "k1", keys: { k1: randomBytes(32).toString("base64") } }), { mode: 0o600 });
    const result = await createBackup({ rootDir: root, out: path.join(scratch, "with-keyring.fxbk"), backupKeyFile: keyFile, keyringFile: keyring, live: false });
    expect(result.keyring).toBe(true);
    const bad = path.join(scratch, "bad.json");
    await writeFile(bad, "{\"version\":1}", { mode: 0o600 });
    await expect(createBackup({ rootDir: root, out: path.join(scratch, "bad.fxbk"), backupKeyFile: keyFile, keyringFile: bad, live: false })).rejects.toMatchObject({ code: "backup.keyring_invalid" });
    expect(existsSync(path.join(scratch, "bad.fxbk"))).toBe(false);
  });
});

describe("backup key files", () => {
  it("never writes over an existing file and refuses a file that is not a key", async () => {
    await expect(createBackupKeyFile(keyFile)).rejects.toMatchObject({ code: "backup.key_exists" });
    const other = path.join(scratch, "other.key");
    await writeFile(other, "{\"kind\":\"fluxiq.backup-key\",\"version\":1,\"key\":\"c2hvcnQ=\"}", { mode: 0o600 });
    await expect(readBackupKeyFile(other)).rejects.toMatchObject({ code: "backup.key_invalid" });
    expect((await readBackupKeyFile(keyFile)).byteLength).toBe(32);
  });
});
