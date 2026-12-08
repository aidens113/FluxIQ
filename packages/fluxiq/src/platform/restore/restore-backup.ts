import { mkdir, mkdtemp, open, readdir, rename, rm, rmdir, stat } from "node:fs/promises";
import path from "node:path";
import { BackupError, readBackupKeyFile, type BackupManifest } from "../backup/index.ts";
import { readBackupArchive, type BackupArchiveSink } from "./read-backup-archive.ts";

export type RestoreBackupInput = {
  archive: string;
  backupKeyFile: string;
  /** The data root to restore into: absent, or an empty folder. */
  rootDir: string;
  /** Where the archived host keyring is written (owner-only, must not exist); required when the archive carries one. */
  keyringOut?: string | undefined;
};

export type RestoreBackupResult = {
  rootDir: string;
  createdAt: string;
  consistency: BackupManifest["consistency"];
  files: number;
  databases: number;
  bytes: number;
  keyringOut: string | null;
};

/**
 * `fluxiq backup restore`: refuses a data root that holds anything, then
 * reads the whole archive once and writes nothing until it has passed every
 * check (`readBackupArchive`). Only then is it read a second time into a
 * private staging folder beside the root (checked again, since the file could
 * change in between), the keyring written owner-only to `keyringOut`, and
 * the staged entries moved up into the root. The staging folder lives inside
 * the root, so a root that is a mounted volume (a container's `/data`) is
 * restored in place; a failure removes everything the restore wrote. Files
 * are owner-only (0600) and folders 0700.
 */
export async function restoreBackup(input: RestoreBackupInput): Promise<RestoreBackupResult> {
  const rootDir = path.resolve(input.rootDir);
  const keyringOut = input.keyringOut === undefined ? null : path.resolve(input.keyringOut);
  await refuseNonEmptyRoot(rootDir);
  if (keyringOut !== null && await exists(keyringOut)) throw new BackupError("restore.keyring_out_exists", `A file already exists at ${keyringOut}; a restore never replaces a keyring.`);
  const backupKey = await readBackupKeyFile(input.backupKeyFile);
  let staging: string | undefined;
  let wroteKeyring = false;
  try {
    const manifest = await readBackupArchive(input.archive, backupKey);
    if (manifest.keyring && keyringOut === null) throw new BackupError("restore.keyring_out_required", "The archive carries the host keyring; name where to write it with --keyring-out.");
    await mkdir(rootDir, { recursive: true, mode: 0o700 });
    staging = await mkdtemp(path.join(rootDir, ".fluxiq-restore-"));
    const staged: { keyring: Buffer | null } = { keyring: null };
    try {
      await readBackupArchive(input.archive, backupKey, stagingSink(staging, (bytes) => void (staged.keyring = Buffer.from(bytes))));
      if (staged.keyring !== null && keyringOut !== null) {
        await writeOwnerOnly(keyringOut, staged.keyring);
        wroteKeyring = true;
      }
    } finally {
      staged.keyring?.fill(0);
    }
    await moveUp(staging, rootDir);
    await rmdir(staging);
    staging = undefined;
    return {
      rootDir,
      createdAt: manifest.createdAt,
      consistency: manifest.consistency,
      files: manifest.entries.length,
      databases: manifest.entries.filter((entry) => entry.sqlite).length,
      bytes: manifest.entries.reduce((total, entry) => total + entry.size, 0),
      keyringOut: wroteKeyring ? keyringOut : null
    };
  } catch (error) {
    try {
      if (wroteKeyring && keyringOut !== null) await rm(keyringOut, { force: true });
      if (staging !== undefined) await removeRestored(rootDir);
    } catch (cleanupError) {
      // The restore's own failure stays the one reported, with what could not be undone beside it.
      const reason = cleanupError instanceof Error ? cleanupError.message : String(cleanupError);
      const code = error instanceof BackupError ? error.code : "restore.failed";
      throw new BackupError(code, `${error instanceof Error ? error.message : String(error)} Undoing the partial restore failed too (${reason}); empty ${rootDir} by hand before restoring again.`, { cause: error });
    }
    throw error;
  } finally {
    backupKey.fill(0);
  }
}

/** Moves each staged top-level entry into the root, which held nothing but the staging folder. */
async function moveUp(staging: string, rootDir: string): Promise<void> {
  const stagingName = path.basename(staging);
  const others = (await readdir(rootDir)).filter((name) => name !== stagingName);
  if (others.length > 0) throw new BackupError("restore.root_not_empty", `Something wrote into ${rootDir} while it was being restored; the restore was undone.`);
  for (const name of await readdir(staging)) await rename(path.join(staging, name), path.join(rootDir, name));
}

/** Undoes a failed restore: the root held nothing before it began, so everything in it now is the restore's. */
async function removeRestored(rootDir: string): Promise<void> {
  for (const name of await readdir(rootDir)) await rm(path.join(rootDir, name), { recursive: true, force: true });
}

function stagingSink(staging: string, keyring: (bytes: Buffer) => void): BackupArchiveSink {
  return {
    async open(entry) {
      const target = path.resolve(staging, ...entry.path.split("/"));
      const relative = path.relative(staging, target);
      if (relative === "" || relative.split(path.sep)[0] === ".." || path.isAbsolute(relative)) {
        throw new BackupError("backup.archive_invalid", `The archive is not a valid backup: ${entry.path} resolves outside the restored root.`);
      }
      await mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
      const handle = await open(target, "wx", 0o600);
      return {
        write: async (chunk) => void (await handle.writeFile(chunk)),
        close: async () => {
          try {
            await handle.sync();
          } finally {
            await handle.close();
          }
        }
      };
    },
    async keyring(bytes) {
      keyring(bytes);
    }
  };
}

async function writeOwnerOnly(file: string, bytes: Buffer): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const handle = await open(file, "wx", 0o600);
  try {
    await handle.writeFile(bytes);
    await handle.sync();
  } finally {
    await handle.close();
  }
}

async function refuseNonEmptyRoot(rootDir: string): Promise<void> {
  let entries: string[];
  try {
    const info = await stat(rootDir);
    if (!info.isDirectory()) throw new BackupError("restore.root_not_empty", `${rootDir} is a file, not an empty folder; a restore writes only into an empty data root.`);
    entries = await readdir(rootDir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  if (entries.length > 0) throw new BackupError("restore.root_not_empty", `The data root ${rootDir} is not empty; a restore writes only into an empty or missing folder and never over existing data.`);
}

async function exists(file: string): Promise<boolean> {
  try {
    await stat(file);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}
