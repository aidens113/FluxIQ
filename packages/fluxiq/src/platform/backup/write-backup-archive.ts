import { createCipheriv, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { link, open, rm, stat } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGzip } from "node:zlib";
import { BACKUP_ARCHIVE_FORMAT } from "./archive-format.ts";
import { BackupError } from "./backup-error.ts";
import type { BackupManifest } from "./types.ts";

/**
 * Writes one archive: the header, then the payload (the manifest's length
 * and JSON, each staged file in manifest order, the keyring) gzipped and
 * encrypted with AES-256-GCM under a key derived for this archive alone,
 * then the tag. It is written to a private temporary file beside `out` and
 * published by a hard link, so `out` appears whole or not at all and an
 * existing file is never replaced. Returns the archive's size.
 */
export async function writeBackupArchive(input: { out: string; backupKey: Buffer; manifest: BackupManifest; staged: readonly string[]; keyring: Buffer | null }): Promise<number> {
  const partial = path.join(path.dirname(input.out), `.${path.basename(input.out)}.${randomUUID()}.partial`);
  const { header, archiveKey, iv } = BACKUP_ARCHIVE_FORMAT.newHeader(input.backupKey);
  const handle = await open(partial, "wx", 0o600);
  try {
    const cipher = createCipheriv("aes-256-gcm", archiveKey, iv);
    cipher.setAAD(header);
    // The last stage writes through the handle itself. A write stream opened on
    // the handle without closing it keeps a hold on it, and closing the handle
    // afterwards then waits forever.
    await pipeline(Readable.from(payload(input.manifest, input.staged, input.keyring)), createGzip(), cipher, async (source: AsyncIterable<Buffer>) => {
      // writeFile writes every byte from the handle's position; write may stop short.
      await handle.writeFile(header);
      for await (const chunk of source) await handle.writeFile(chunk);
      await handle.writeFile(cipher.getAuthTag());
    });
    await handle.sync();
  } catch (error) {
    await handle.close();
    await rm(partial, { force: true });
    throw error;
  } finally {
    archiveKey.fill(0);
  }
  await handle.close();
  try {
    await link(partial, input.out);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new BackupError("backup.out_exists", `A file already exists at ${input.out}; a backup never replaces another file.`);
    throw error;
  } finally {
    await rm(partial, { force: true });
  }
  return (await stat(input.out)).size;
}

async function* payload(manifest: BackupManifest, staged: readonly string[], keyring: Buffer | null): AsyncGenerator<Buffer> {
  const json = Buffer.from(JSON.stringify(manifest), "utf8");
  const length = Buffer.alloc(4);
  length.writeUInt32BE(json.byteLength);
  yield length;
  yield json;
  for (const file of staged) {
    for await (const chunk of createReadStream(file)) yield chunk as Buffer;
  }
  if (keyring) yield keyring;
}
