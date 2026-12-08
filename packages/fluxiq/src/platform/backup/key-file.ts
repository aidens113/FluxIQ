import { randomBytes } from "node:crypto";
import { open } from "node:fs/promises";
import { BackupError } from "./backup-error.ts";
import { readPrivateFile } from "./read-private-file.ts";

// The backup key: 32 random bytes in their own owner-only file, kept apart from
// every archive it encrypts (an archive never holds it). The file is
// `{"kind":"fluxiq.backup-key","version":1,"key":"<base64>"}`.

const KIND = "fluxiq.backup-key";

/** Writes a new backup key to `file`, which must not exist yet, readable by its owner only. */
export async function createBackupKeyFile(file: string): Promise<void> {
  const key = randomBytes(32);
  const text = Buffer.from(`${JSON.stringify({ kind: KIND, version: 1, key: key.toString("base64") })}\n`, "utf8");
  let handle;
  try {
    handle = await open(file, "wx", 0o600);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new BackupError("backup.key_exists", `A file already exists at ${file}; a backup key is never written over another file.`);
    throw error;
  }
  try {
    await handle.writeFile(text);
    await handle.sync();
  } finally {
    await handle.close();
    key.fill(0);
    text.fill(0);
  }
}

/**
 * Reads a backup key file. Refuses a link, anything but a regular file and,
 * outside Windows, a file other users may read or write. The caller zeroes
 * the returned key.
 */
export async function readBackupKeyFile(file: string): Promise<Buffer> {
  const bytes = await readPrivateFile(file, { label: "backup key", missing: "backup.key_missing", invalid: "backup.key_invalid", notPrivate: "backup.key_not_private" });
  try {
    return parseKey(bytes.toString("utf8"), file);
  } finally {
    bytes.fill(0);
  }
}

function parseKey(text: string, file: string): Buffer {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new BackupError("backup.key_invalid", `The backup key at ${file} is not a FluxIQ backup key.`);
  }
  const row = value as { kind?: unknown; version?: unknown; key?: unknown } | null;
  if (!row || typeof row !== "object" || row.kind !== KIND || row.version !== 1 || typeof row.key !== "string") {
    throw new BackupError("backup.key_invalid", `The backup key at ${file} is not a FluxIQ backup key.`);
  }
  const key = Buffer.from(row.key, "base64");
  if (key.byteLength !== 32 || key.toString("base64") !== row.key) {
    key.fill(0);
    throw new BackupError("backup.key_invalid", `The backup key at ${file} does not hold a 32-byte key.`);
  }
  return key;
}
