import { createHash } from "node:crypto";
import { constants, createReadStream } from "node:fs";
import { copyFile, mkdir, stat } from "node:fs/promises";
import path from "node:path";
import type { RootFile } from "./list-root-files.ts";
import { snapshotSqliteDatabase } from "./snapshot-sqlite-database.ts";
import type { BackupManifestEntry } from "./types.ts";

/** A snapshot copied into a private staging folder: each entry and where its copy is. */
export type StagedSnapshot = Array<{ entry: BackupManifestEntry; staged: string }>;

/**
 * Copies every listed file into `stagingDir` (owner-only, made by the caller),
 * each database through SQLite, and hashes the copies, so the archive is
 * written from a snapshot nothing else changes. With `live`, a plain file the
 * server removed after the listing is skipped.
 */
export async function takeSnapshot(files: readonly RootFile[], stagingDir: string, options: { live: boolean }): Promise<StagedSnapshot> {
  const folder = path.join(stagingDir, "files");
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const staged: StagedSnapshot = [];
  for (const [index, file] of files.entries()) {
    const target = path.join(folder, String(index));
    if (file.sqlite) await snapshotSqliteDatabase(file.absolute, target, file.relative);
    else if (!(await copyPlain(file.absolute, target, options.live))) continue;
    const size = (await stat(target)).size;
    staged.push({ entry: { path: file.relative, size, sha256: await sha256File(target), sqlite: file.sqlite }, staged: target });
  }
  return staged;
}

async function copyPlain(source: string, target: string, live: boolean): Promise<boolean> {
  try {
    await copyFile(source, target, constants.COPYFILE_EXCL);
    return true;
  } catch (error) {
    if (live && (error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

async function sha256File(file: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest("hex");
}
