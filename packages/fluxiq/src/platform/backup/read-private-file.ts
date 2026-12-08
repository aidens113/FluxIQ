import { constants } from "node:fs";
import { lstat, open } from "node:fs/promises";
import { BackupError } from "./backup-error.ts";

/** What a private file is called in a refusal, and the code each refusal carries. */
export type PrivateFileCodes = { label: string; missing: string; invalid: string; notPrivate: string };

/**
 * Reads a file that holds a secret (the backup key, the host keyring).
 * Refuses a missing file, a link or anything but a regular file and, outside
 * Windows, a file other users may read or write, each with its own code. The
 * caller zeroes the returned bytes.
 */
export async function readPrivateFile(file: string, codes: PrivateFileCodes): Promise<Buffer> {
  let stat;
  try {
    stat = await lstat(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") throw new BackupError(codes.missing, `There is no ${codes.label} at ${file}.`);
    throw error;
  }
  if (!stat.isFile() || stat.isSymbolicLink()) throw new BackupError(codes.invalid, `The ${codes.label} at ${file} is not a regular file.`);
  if (process.platform !== "win32" && (stat.mode & 0o077) !== 0) {
    throw new BackupError(codes.notPrivate, `The ${codes.label} at ${file} may be read or written by other users; make it owner-only (chmod 600).`);
  }
  const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    return await handle.readFile();
  } finally {
    await handle.close();
  }
}
