import { createHash } from "node:crypto";
import { mkdtemp, rm, stat } from "node:fs/promises";
import path from "node:path";
import { parseSecretKeyHostKeyring } from "../custody/keyring/index.ts";
import { BackupError } from "./backup-error.ts";
import { readBackupKeyFile } from "./key-file.ts";
import { BACKUP_STATUS } from "./status.ts";
import { listRootFiles } from "./list-root-files.ts";
import { readPrivateFile } from "./read-private-file.ts";
import { takeSnapshot } from "./take-snapshot.ts";
import type { BackupManifest, CreateBackupResult } from "./types.ts";
import { writeBackupArchive } from "./write-backup-archive.ts";

export type CreateBackupInput = {
  /** The data root: the folder that holds the state directory (`.fluxiq`) and, under `service`, `workspaces/`. */
  rootDir: string;
  /** The archive to write; must not exist and must lie outside the data root. */
  out: string;
  backupKeyFile: string;
  /** The host keyring file the server reads (`FLUXIQ_SECRET_KEYS_KEYRING_FILE`), carried in the archive beside the root. */
  keyringFile?: string | undefined;
  /** True when a server is serving the root: each database is still copied by SQLite at one moment of its own. */
  live: boolean;
  stateDirName?: string;
  now?: () => Date;
};

/**
 * `fluxiq backup create`: one encrypted, authenticated archive of a data root
 * (accounts and credentials, workspaces, Flows, datasets, sealed keys,
 * commerce, environments, profiles, everything under the root except what
 * `listRootFiles` leaves out) and the host keyring, under the backup key,
 * which the archive never holds. Copies go through a private staging folder
 * beside `out`, removed afterwards. Every attempt is recorded in the root's
 * backup status (`BACKUP_STATUS`), a failure with its code.
 */
export async function createBackup(input: CreateBackupInput): Promise<CreateBackupResult> {
  const rootDir = path.resolve(input.rootDir);
  const stateDirName = input.stateDirName ?? ".fluxiq";
  const at = (input.now ?? (() => new Date()))().toISOString();
  if (!(await isDirectory(path.join(rootDir, stateDirName)))) {
    throw new BackupError("backup.root_missing", `There is no FluxIQ data at ${rootDir} (no ${stateDirName} folder).`);
  }
  try {
    const result = await create(input, rootDir, stateDirName, at);
    await BACKUP_STATUS.record(rootDir, { at }, stateDirName);
    return result;
  } catch (error) {
    const code = error instanceof BackupError ? error.code : "backup.failed";
    try {
      await BACKUP_STATUS.record(rootDir, { at, failureCode: code }, stateDirName);
    } catch (statusError) {
      // The backup's own failure stays the one reported, with the status's beside it.
      const reason = statusError instanceof Error ? statusError.message : String(statusError);
      throw new BackupError(code, `${error instanceof Error ? error.message : String(error)} The backup status could not be recorded either: ${reason}`, { cause: error });
    }
    throw error;
  }
}

async function create(input: CreateBackupInput, rootDir: string, stateDirName: string, createdAt: string): Promise<CreateBackupResult> {
  const out = path.resolve(input.out);
  const relative = path.relative(rootDir, out);
  if (relative === "" || (relative.split(path.sep)[0] !== ".." && !path.isAbsolute(relative))) {
    throw new BackupError("backup.out_inside_root", `The archive ${out} would lie inside the data root it backs up; write it elsewhere.`);
  }
  if (await exists(out)) throw new BackupError("backup.out_exists", `A file already exists at ${out}; a backup never replaces another file.`);
  const backupKey = await readBackupKeyFile(input.backupKeyFile);
  let keyring: Buffer | null = null;
  let staging: string | undefined;
  try {
    keyring = input.keyringFile === undefined ? null : await readKeyring(input.keyringFile);
    staging = await mkdtemp(path.join(path.dirname(out), ".fluxiq-backup-"));
    const files = await listRootFiles(rootDir, { stateDirName, live: input.live });
    const snapshot = await takeSnapshot(files, staging, { live: input.live });
    const manifest: BackupManifest = {
      kind: "fluxiq.backup",
      schema: 1,
      createdAt,
      consistency: input.live ? "live" : "stopped",
      entries: snapshot.map(({ entry }) => entry),
      keyring: keyring === null ? null : { size: keyring.byteLength, sha256: sha256(keyring) }
    };
    const archiveBytes = await writeBackupArchive({ out, backupKey, manifest, staged: snapshot.map(({ staged }) => staged), keyring });
    return {
      archive: out,
      createdAt,
      consistency: manifest.consistency,
      files: manifest.entries.length,
      databases: manifest.entries.filter((entry) => entry.sqlite).length,
      bytes: manifest.entries.reduce((total, entry) => total + entry.size, 0),
      archiveBytes,
      keyring: keyring !== null
    };
  } finally {
    backupKey.fill(0);
    keyring?.fill(0);
    if (staging !== undefined) await rm(staging, { recursive: true, force: true });
  }
}

async function readKeyring(file: string): Promise<Buffer> {
  const bytes = await readPrivateFile(file, { label: "host keyring", missing: "backup.keyring_missing", invalid: "backup.keyring_invalid", notPrivate: "backup.keyring_not_private" });
  try {
    parseSecretKeyHostKeyring(bytes.toString("utf8"));
  } catch {
    bytes.fill(0);
    throw new BackupError("backup.keyring_invalid", `The file at ${file} is not a FluxIQ host keyring.`);
  }
  return bytes;
}

function sha256(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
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

async function isDirectory(directory: string): Promise<boolean> {
  try {
    return (await stat(directory)).isDirectory();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}
