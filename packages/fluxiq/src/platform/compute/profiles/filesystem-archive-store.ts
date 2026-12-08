import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { createWriteStream } from "node:fs";
import { mkdir, open, readdir, rename, rm, unlink, type FileHandle } from "node:fs/promises";
import path from "node:path";
import type { Readable, Writable } from "node:stream";
import { assertProfileIds } from "./assert-profile-ids.ts";
import type { ProfileArchiveReader, ProfileArchiveRef, ProfileArchiveStore } from "./types.ts";

const ARCHIVE_NAME = /^([1-9][0-9]{0,14})-[0-9a-f]{16}\.fxpa$/u;
const PARTIAL_NAME = /^\.([1-9][0-9]{0,14})-[0-9a-f]{16}\.fxpa\.partial$/u;

/**
 * Archives as files: `<root>/<workspace>/<environment>/<generation>-<random>.fxpa`, the composition giving
 * `<data root>/platform/compute/profiles` as the root. A write goes to a hidden `.partial` name, is flushed
 * to disk, then renamed into place (and the folder flushed), so a crash leaves either the whole archive or
 * no archive under its final name. Folders are private to the server's user.
 */
export class FilesystemArchiveStore implements ProfileArchiveStore {
  private readonly root: string;

  constructor(options: { rootDir: string }) {
    this.root = path.resolve(options.rootDir);
  }

  async write(ref: ProfileArchiveRef & { generation: number }, fill: (sink: Writable) => Promise<void>): Promise<{ archive: string; bytes: number }> {
    if (!Number.isSafeInteger(ref.generation) || ref.generation < 1) throw new TypeError("Invalid profile generation.");
    const directory = this.environmentDirectory(ref);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const archive = `${ref.generation}-${randomBytes(8).toString("hex")}.fxpa`;
    const partial = path.join(directory, `.${archive}.partial`);
    // `flush` makes the stream flush the file to disk before it closes; the stream's pipeline waits for that.
    const sink = createWriteStream(partial, { flags: "wx", mode: 0o600, flush: true });
    try {
      await fill(sink);
      if (!sink.writableEnded) throw new Error("The profile archive was not finished by its writer.");
      if (!sink.closed) await once(sink, "close");
      const bytes = sink.bytesWritten;
      await rename(partial, path.join(directory, archive));
      await syncDirectory(directory);
      return { archive, bytes };
    } catch (error) {
      const cleanup: unknown[] = [];
      if (!sink.closed) {
        const closed = once(sink, "close");
        sink.destroy();
        await closed.catch((closeError: unknown) => { cleanup.push(closeError); });
      }
      await unlink(partial).catch((unlinkError: NodeJS.ErrnoException) => {
        if (unlinkError.code !== "ENOENT") cleanup.push(unlinkError);
      });
      if (cleanup.length > 0) throw new AggregateError([error, ...cleanup], "The profile archive could not be written, and its partial file could not be cleaned up.");
      throw error;
    }
  }

  async open(ref: ProfileArchiveRef & { archive: string }): Promise<ProfileArchiveReader | undefined> {
    const file = this.archivePath(ref);
    let handle: FileHandle;
    try {
      handle = await open(file, "r");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
    return archiveReader(handle);
  }

  async remove(ref: ProfileArchiveRef & { archive: string }): Promise<void> {
    await unlink(this.archivePath(ref)).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
    });
  }

  async removeOlder(ref: ProfileArchiveRef & { generation: number }): Promise<void> {
    const directory = this.environmentDirectory(ref);
    let names: string[];
    try {
      names = await readdir(directory);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw error;
    }
    for (const name of names) {
      const match = ARCHIVE_NAME.exec(name) ?? PARTIAL_NAME.exec(name);
      if (!match || Number(match[1]) >= ref.generation) continue;
      await unlink(path.join(directory, name)).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
      });
    }
  }

  async removeEnvironment(ref: ProfileArchiveRef): Promise<void> {
    await rm(this.environmentDirectory(ref), { recursive: true, force: true });
  }

  async removeWorkspace(workspaceId: string): Promise<void> {
    assertProfileIds(workspaceId);
    await rm(path.join(this.root, workspaceId), { recursive: true, force: true });
  }

  private environmentDirectory(ref: ProfileArchiveRef): string {
    assertProfileIds(ref.workspaceId, ref.environmentId);
    return path.join(this.root, ref.workspaceId, ref.environmentId);
  }

  private archivePath(ref: ProfileArchiveRef & { archive: string }): string {
    if (typeof ref.archive !== "string" || !ARCHIVE_NAME.test(ref.archive)) throw new TypeError("Invalid profile archive name.");
    return path.join(this.environmentDirectory(ref), ref.archive);
  }
}

function archiveReader(handle: FileHandle): ProfileArchiveReader {
  let closed = false;
  const close = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    await handle.close();
  };
  return {
    async head(length: number): Promise<Buffer> {
      const buffer = Buffer.alloc(length);
      let read = 0;
      while (read < length) {
        const { bytesRead } = await handle.read(buffer, read, length - read, read);
        if (bytesRead === 0) break;
        read += bytesRead;
      }
      return buffer.subarray(0, read);
    },
    stream(start: number): Readable {
      // The stream owns the handle from here and closes it when it ends or is destroyed.
      closed = true;
      return handle.createReadStream({ start, autoClose: true });
    },
    close
  };
}

/** Makes a rename durable. Windows cannot open a folder to flush it, so there the rename is left to the file system's journal. */
async function syncDirectory(directory: string): Promise<void> {
  if (process.platform === "win32") return;
  const handle = await open(directory, "r");
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}
