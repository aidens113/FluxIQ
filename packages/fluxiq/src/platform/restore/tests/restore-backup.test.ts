// @fluxiq-test-group real-sql
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, truncate, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sqlite3 from "sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createBackupKeyFile, createBackup } from "../../backup/index.ts";
import { restoreBackup } from "../restore-backup.ts";

// A backup restored into an empty root holds the same bytes and rows, and a
// changed, cut short or foreign archive, a wrong key or an occupied root is
// refused before anything is written.

let scratch: string;
let root: string;
let keyFile: string;
let keyringFile: string;
let archive: string;

beforeEach(async () => {
  scratch = await mkdtemp(path.join(os.tmpdir(), "fluxiq-restore-backup-"));
  root = path.join(scratch, "data");
  keyFile = path.join(scratch, "backup.key");
  keyringFile = path.join(scratch, "keyring.json");
  archive = path.join(scratch, "root.fxbk");
  await createBackupKeyFile(keyFile);
  await writeFile(keyringFile, JSON.stringify({ version: 1, currentKeyId: "k1", keys: { k1: randomBytes(32).toString("base64") } }), { mode: 0o600 });
  const state = path.join(root, ".fluxiq");
  await mkdir(path.join(state, "artifacts", "nested"), { recursive: true });
  await writeFile(path.join(state, "config.json"), "{\"version\":2}\n");
  await writeFile(path.join(state, "artifacts", "nested", "blob.bin"), randomBytes(200_000));
  await writeFile(path.join(state, "artifacts", "empty.txt"), "");
  await database(path.join(state, "global.sqlite"), 40);
  await createBackup({ rootDir: root, out: archive, backupKeyFile: keyFile, keyringFile, live: false });
});

afterEach(async () => {
  await rm(scratch, { recursive: true, force: true });
});

async function database(file: string, rows: number): Promise<void> {
  const db = new sqlite3.Database(file);
  const run = (sql: string, params: unknown[] = []) => new Promise<void>((resolve, reject) => db.run(sql, params, (error) => (error ? reject(error) : resolve())));
  await run("pragma journal_mode = WAL");
  await run("create table items (id integer primary key, label text)");
  for (let index = 0; index < rows; index += 1) await run("insert into items (label) values (?)", [`row ${index}`]);
  await new Promise<void>((resolve, reject) => db.close((error) => (error ? reject(error) : resolve())));
}

async function labels(file: string): Promise<string[]> {
  const db = new sqlite3.Database(file, sqlite3.OPEN_READONLY);
  try {
    return await new Promise<string[]>((resolve, reject) => db.all<{ label: string }>("select label from items order by id", (error, rows) => (error ? reject(error) : resolve(rows.map((row) => row.label)))));
  } finally {
    await new Promise<void>((resolve) => db.close(() => resolve()));
  }
}

async function corrupt(at: (size: number) => number): Promise<void> {
  const bytes = await readFile(archive);
  const index = at(bytes.byteLength);
  bytes[index] = bytes[index]! ^ 0x01;
  await writeFile(archive, bytes);
}

describe("restoreBackup", () => {
  it("restores the same files, rows and keyring into a missing root, owner-only", async () => {
    const target = path.join(scratch, "restored");
    const keyringOut = path.join(scratch, "secrets", "keyring.json");
    const result = await restoreBackup({ archive, backupKeyFile: keyFile, rootDir: target, keyringOut });
    expect(result).toMatchObject({ rootDir: target, consistency: "stopped", files: 4, databases: 1, keyringOut });
    expect(await readFile(path.join(target, ".fluxiq", "artifacts", "nested", "blob.bin"))).toEqual(await readFile(path.join(root, ".fluxiq", "artifacts", "nested", "blob.bin")));
    expect(await readFile(path.join(target, ".fluxiq", "artifacts", "empty.txt"), "utf8")).toBe("");
    expect(await labels(path.join(target, ".fluxiq", "global.sqlite"))).toEqual(await labels(path.join(root, ".fluxiq", "global.sqlite")));
    expect(await readFile(keyringOut)).toEqual(await readFile(keyringFile));
    expect((await readdir(target)).sort()).toEqual([".fluxiq"]);
    if (process.platform !== "win32") {
      expect((await stat(path.join(target, ".fluxiq", "config.json"))).mode & 0o077).toBe(0);
      expect((await stat(keyringOut)).mode & 0o077).toBe(0);
    }
  });

  it("restores into an existing empty folder, as a mounted volume is", async () => {
    const target = path.join(scratch, "volume");
    await mkdir(target);
    await restoreBackup({ archive, backupKeyFile: keyFile, rootDir: target, keyringOut: path.join(scratch, "k.json") });
    expect((await readdir(target)).sort()).toEqual([".fluxiq"]);
  });

  it("refuses a root that holds anything, before reading the archive", async () => {
    const target = path.join(scratch, "occupied");
    await mkdir(target);
    await writeFile(path.join(target, "keep.txt"), "mine");
    await expect(restoreBackup({ archive, backupKeyFile: keyFile, rootDir: target, keyringOut: path.join(scratch, "k.json") })).rejects.toMatchObject({ code: "restore.root_not_empty" });
    expect(await readdir(target)).toEqual(["keep.txt"]);
    expect(existsSync(path.join(scratch, "k.json"))).toBe(false);
  });

  it("refuses a changed archive and writes nothing", async () => {
    await corrupt((size) => Math.floor(size / 2));
    const target = path.join(scratch, "tampered");
    await expect(restoreBackup({ archive, backupKeyFile: keyFile, rootDir: target, keyringOut: path.join(scratch, "k.json") })).rejects.toMatchObject({ code: "backup.archive_invalid" });
    expect(existsSync(target)).toBe(false);
    expect(existsSync(path.join(scratch, "k.json"))).toBe(false);
  });

  it("refuses a changed header or tag", async () => {
    await corrupt((size) => size - 1);
    await expect(restoreBackup({ archive, backupKeyFile: keyFile, rootDir: path.join(scratch, "a"), keyringOut: path.join(scratch, "k.json") })).rejects.toMatchObject({ code: "backup.archive_invalid" });
    await corrupt((size) => size - 1);
    await corrupt(() => 60);
    await expect(restoreBackup({ archive, backupKeyFile: keyFile, rootDir: path.join(scratch, "b"), keyringOut: path.join(scratch, "k.json") })).rejects.toMatchObject({ code: "backup.archive_invalid" });
  });

  it("refuses an archive cut short, however short", async () => {
    const size = (await stat(archive)).size;
    await truncate(archive, size - 100);
    await expect(restoreBackup({ archive, backupKeyFile: keyFile, rootDir: path.join(scratch, "a"), keyringOut: path.join(scratch, "k.json") })).rejects.toMatchObject({ code: "backup.archive_invalid" });
    await truncate(archive, 80);
    await expect(restoreBackup({ archive, backupKeyFile: keyFile, rootDir: path.join(scratch, "b"), keyringOut: path.join(scratch, "k.json") })).rejects.toMatchObject({ code: "backup.archive_invalid" });
    await truncate(archive, 4);
    await expect(restoreBackup({ archive, backupKeyFile: keyFile, rootDir: path.join(scratch, "c"), keyringOut: path.join(scratch, "k.json") })).rejects.toMatchObject({ code: "backup.not_an_archive" });
    for (const name of ["a", "b", "c"]) expect(existsSync(path.join(scratch, name))).toBe(false);
  });

  it("names a wrong key as such", async () => {
    const otherKey = path.join(scratch, "other.key");
    await createBackupKeyFile(otherKey);
    await expect(restoreBackup({ archive, backupKeyFile: otherKey, rootDir: path.join(scratch, "a"), keyringOut: path.join(scratch, "k.json") })).rejects.toMatchObject({ code: "backup.wrong_key" });
    expect(existsSync(path.join(scratch, "a"))).toBe(false);
  });

  it("refuses a file that is not an archive", async () => {
    const other = path.join(scratch, "notes.txt");
    await writeFile(other, "x".repeat(500));
    await expect(restoreBackup({ archive: other, backupKeyFile: keyFile, rootDir: path.join(scratch, "a") })).rejects.toMatchObject({ code: "backup.not_an_archive" });
  });

  it("asks where the archived keyring goes, and never writes over an existing one", async () => {
    await expect(restoreBackup({ archive, backupKeyFile: keyFile, rootDir: path.join(scratch, "a") })).rejects.toMatchObject({ code: "restore.keyring_out_required" });
    expect(existsSync(path.join(scratch, "a"))).toBe(false);
    await expect(restoreBackup({ archive, backupKeyFile: keyFile, rootDir: path.join(scratch, "a"), keyringOut: keyringFile })).rejects.toMatchObject({ code: "restore.keyring_out_exists" });
  });
});
