import { open, readdir } from "node:fs/promises";
import path from "node:path";
import { BackupError } from "./backup-error.ts";

/** One file a snapshot takes: its `/`-separated path below the root, where it is, and whether it is a SQLite database. */
export type RootFile = { relative: string; absolute: string; sqlite: boolean };

const SQLITE_HEADER = Buffer.from("SQLite format 3\u0000", "latin1");
const SIDECARS = ["-wal", "-shm", "-journal"] as const;
/** Rebuildable or transient folders of any state root (the platform's and each workspace's). */
const TRANSIENT = new Set(["cache", "tmp"]);

/**
 * Every file of a data root that belongs in a backup. Left out: the serving
 * claim beside the state directory (`.fluxiq.owner`, which only a running
 * process holds), each state root's `cache/` and `tmp/` (rebuilt on demand),
 * the platform's own backup status (`.fluxiq/platform/backup/`, which
 * describes this server's backups, not the data), and each database's
 * `-wal`, `-shm` and `-journal` files, whose committed content SQLite copies
 * with the database. A link or any other non-regular entry is refused: the
 * backup would otherwise follow it out of the root. With `live`, a file or
 * folder removed while the walk runs is skipped, as the server removed it.
 */
export async function listRootFiles(rootDir: string, options: { stateDirName?: string; live?: boolean } = {}): Promise<RootFile[]> {
  const stateDirName = options.stateDirName ?? ".fluxiq";
  const found: RootFile[] = [];
  await walk(path.resolve(rootDir), [], { stateDirName, live: options.live === true, found });
  const databases = new Set(found.filter((file) => file.sqlite).map((file) => file.relative));
  return found
    .filter((file) => !SIDECARS.some((suffix) => file.relative.endsWith(suffix) && databases.has(file.relative.slice(0, -suffix.length))))
    .sort((left, right) => (left.relative < right.relative ? -1 : left.relative > right.relative ? 1 : 0));
}

type Walk = { stateDirName: string; live: boolean; found: RootFile[] };

async function walk(directory: string, segments: readonly string[], context: Walk): Promise<void> {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (context.live && (error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  for (const entry of entries) {
    const next = [...segments, entry.name];
    if (excluded(next, context.stateDirName)) continue;
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      await walk(absolute, next, context);
      continue;
    }
    if (!entry.isFile()) {
      throw new BackupError("backup.unsupported_entry", `The data root holds ${next.join("/")}, which is not a regular file or folder (a link, socket or device); a backup never follows one out of the root.`);
    }
    const sqlite = await isSqlite(absolute, context.live);
    if (sqlite === null) continue;
    context.found.push({ relative: next.join("/"), absolute, sqlite });
  }
}

function excluded(segments: readonly string[], stateDirName: string): boolean {
  if (segments.length === 1 && segments[0]!.startsWith(`${stateDirName}.owner`)) return true;
  if (segments.length === 3 && segments[0] === stateDirName && segments[1] === "platform" && segments[2] === "backup") return true;
  for (let index = 0; index < segments.length - 1; index += 1) {
    if (segments[index] === stateDirName && TRANSIENT.has(segments[index + 1]!)) return true;
  }
  return false;
}

/** Whether the file starts with SQLite's header; null when a live server removed it meanwhile. */
async function isSqlite(file: string, live: boolean): Promise<boolean | null> {
  let handle;
  try {
    handle = await open(file, "r");
  } catch (error) {
    if (live && (error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  try {
    const head = Buffer.alloc(SQLITE_HEADER.byteLength);
    const { bytesRead } = await handle.read(head, 0, head.byteLength, 0);
    return bytesRead === head.byteLength && head.equals(SQLITE_HEADER);
  } finally {
    await handle.close();
  }
}
