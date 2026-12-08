import { createDecipheriv, createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { open } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { createGunzip } from "node:zlib";
import { BACKUP_ARCHIVE_FORMAT, BackupError, parseBackupManifest, type BackupManifest, type BackupManifestEntry } from "../backup/index.ts";

/** Where a read archive's contents go; without one the archive is only checked. */
export type BackupArchiveSink = {
  /** Opens one file of the snapshot for writing, in manifest order. */
  open(entry: BackupManifestEntry): Promise<{ write(chunk: Buffer): Promise<void>; close(): Promise<void> }>;
  /** The keyring carried beside the root; the sink zeroes nothing it did not copy. */
  keyring(bytes: Buffer): Promise<void>;
};

/** The largest manifest read: far beyond any real root's, and refused before it is buffered. */
/**
 * Reads a whole archive: decrypts it, checks the manifest, checks every file
 * against its size and SHA-256, and finally the GCM tag over everything, so a
 * tampered, truncated or reordered archive and a wrong key are each refused
 * (`backup.not_an_archive`, `backup.wrong_key`, `backup.unsupported_format`,
 * `backup.archive_invalid`). With a sink, files are handed to it as they are
 * read, before the tag is checked: the sink writes somewhere disposable and
 * the caller keeps nothing unless this resolves. A sink's own failure is
 * `restore.write_failed`.
 */
export async function readBackupArchive(archive: string, backupKey: Buffer, sink?: BackupArchiveSink): Promise<BackupManifest> {
  const { headerBytes, tagBytes } = BACKUP_ARCHIVE_FORMAT;
  const handle = await open(archive, "r");
  let header: Buffer;
  let tag: Buffer;
  let size: number;
  try {
    size = (await handle.stat()).size;
    header = Buffer.alloc(Math.min(size, headerBytes));
    await handle.read(header, 0, header.byteLength, 0);
    tag = Buffer.alloc(tagBytes);
    if (size >= headerBytes + tagBytes) await handle.read(tag, 0, tagBytes, size - tagBytes);
  } finally {
    await handle.close();
  }
  const { archiveKey, iv } = BACKUP_ARCHIVE_FORMAT.openHeader(header, backupKey);
  try {
    if (size <= headerBytes + tagBytes) throw new BackupError("backup.archive_invalid", "The archive is truncated: it holds no encrypted content.");
    const decipher = createDecipheriv("aes-256-gcm", archiveKey, iv);
    decipher.setAAD(header);
    decipher.setAuthTag(tag);
    let manifest: BackupManifest | undefined;
    await pipeline(
      createReadStream(archive, { start: headerBytes, end: size - tagBytes - 1 }),
      decipher,
      createGunzip(),
      async (source: AsyncIterable<Buffer>) => {
        manifest = await readPayload(new ChunkReader(source[Symbol.asyncIterator]()), sink);
      }
    );
    if (!manifest) throw new BackupError("backup.archive_invalid", "The archive is not a valid backup: it ended early.");
    return manifest;
  } catch (error) {
    if (error instanceof BackupError) throw error;
    throw new BackupError("backup.archive_invalid", "The archive failed its integrity check: it was changed, truncated or corrupted after it was written.", { cause: error });
  } finally {
    archiveKey.fill(0);
  }
}

async function readPayload(reader: ChunkReader, sink: BackupArchiveSink | undefined): Promise<BackupManifest> {
  const length = (await reader.exact(4)).readUInt32BE(0);
  if (length === 0) throw new BackupError("backup.archive_invalid", "The archive is not a valid backup: its manifest is empty.");
  const manifest = parseBackupManifest((await reader.exact(length)).toString("utf8"));
  for (const entry of manifest.entries) {
    const hash = createHash("sha256");
    const target = sink ? await sinkStep(() => sink.open(entry)) : null;
    for await (const piece of reader.pieces(entry.size)) {
      hash.update(piece);
      if (target) await sinkStep(() => target.write(piece));
    }
    if (target) await sinkStep(() => target.close());
    if (hash.digest("hex") !== entry.sha256) throw new BackupError("backup.archive_invalid", `The archive is not a valid backup: ${entry.path} does not match its recorded hash.`);
  }
  if (manifest.keyring) {
    const keyring = await reader.exact(manifest.keyring.size);
    try {
      if (createHash("sha256").update(keyring).digest("hex") !== manifest.keyring.sha256) throw new BackupError("backup.archive_invalid", "The archive is not a valid backup: its keyring does not match its recorded hash.");
      if (sink) await sinkStep(() => sink.keyring(keyring));
    } finally {
      keyring.fill(0);
    }
  }
  if (!(await reader.atEnd())) throw new BackupError("backup.archive_invalid", "The archive is not a valid backup: it holds data its manifest does not list.");
  return manifest;
}

async function sinkStep<T>(step: () => Promise<T>): Promise<T> {
  try {
    return await step();
  } catch (error) {
    if (error instanceof BackupError) throw error;
    const reason = error instanceof Error && "code" in error ? String(error.code) : error instanceof Error ? error.message : String(error);
    throw new BackupError("restore.write_failed", `The restore could not write a file (${reason}).`, { cause: error });
  }
}

/** Exact-length reads over a stream of chunks. */
class ChunkReader {
  private buffered: Buffer = Buffer.alloc(0);
  private done = false;
  private readonly source: AsyncIterator<Buffer>;

  constructor(source: AsyncIterator<Buffer>) {
    this.source = source;
  }

  async exact(length: number): Promise<Buffer> {
    const parts: Buffer[] = [];
    for await (const piece of this.pieces(length)) parts.push(piece);
    return Buffer.concat(parts, length);
  }

  /** Exactly `length` bytes, in the pieces they arrive in; an archive that ends first is invalid. */
  async *pieces(length: number): AsyncGenerator<Buffer> {
    let remaining = length;
    while (remaining > 0) {
      if (this.buffered.byteLength === 0 && !(await this.fill())) throw new BackupError("backup.archive_invalid", "The archive is not a valid backup: it ends before its last file.");
      const piece = this.buffered.subarray(0, Math.min(remaining, this.buffered.byteLength));
      this.buffered = this.buffered.subarray(piece.byteLength);
      remaining -= piece.byteLength;
      yield piece;
    }
  }

  /** True once the stream has ended with nothing left over. Drains the stream, so the decryption's final check runs. */
  async atEnd(): Promise<boolean> {
    if (this.buffered.byteLength > 0) return false;
    return !(await this.fill());
  }

  private async fill(): Promise<boolean> {
    while (!this.done) {
      const next = await this.source.next();
      if (next.done) {
        this.done = true;
        return false;
      }
      if (next.value.byteLength > 0) {
        this.buffered = Buffer.from(next.value);
        return true;
      }
    }
    return false;
  }
}
