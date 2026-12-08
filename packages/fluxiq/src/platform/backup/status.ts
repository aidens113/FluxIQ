import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { BackupError } from "./backup-error.ts";
import type { BackupStatus } from "./types.ts";

/**
 * The backup status file monitoring reads, `<data root>/<state dir>/platform/backup/status.json`
 * (`schema` 1; the shape is fixed): when a backup was last attempted, when one
 * last succeeded and the most recent failure's code. Written whole, through a
 * temporary file and a rename, so a reader never sees half of it.
 */
export const BACKUP_STATUS = {
  file(rootDir: string, stateDirName = ".fluxiq"): string {
    return path.join(path.resolve(rootDir), stateDirName, "platform", "backup", "status.json");
  },

  /** The recorded status, or null when there is none; `backup.status_unreadable` when the file is not a status. */
  async read(rootDir: string, stateDirName?: string): Promise<BackupStatus | null> {
    let text: string;
    try {
      text = await readFile(BACKUP_STATUS.file(rootDir, stateDirName), "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
    let value: Partial<BackupStatus> | null;
    try {
      value = JSON.parse(text) as Partial<BackupStatus> | null;
    } catch (error) {
      throw new BackupError("backup.status_unreadable", "The backup status file is not JSON.", { cause: error });
    }
    if (!value || value.schema !== 1 || typeof value.lastAttemptAt !== "string") throw new BackupError("backup.status_unreadable", "The backup status file is not a schema 1 status.");
    return {
      schema: 1,
      lastAttemptAt: value.lastAttemptAt,
      lastSuccessAt: typeof value.lastSuccessAt === "string" ? value.lastSuccessAt : null,
      lastFailure: value.lastFailure && typeof value.lastFailure.at === "string" && typeof value.lastFailure.code === "string" ? { at: value.lastFailure.at, code: value.lastFailure.code } : null
    };
  },

  /** Records one attempt at `at`: a success when `failureCode` is absent. The earlier failure is kept after a success. */
  async record(rootDir: string, attempt: { at: string; failureCode?: string }, stateDirName?: string): Promise<BackupStatus> {
    let previous: BackupStatus | null;
    try {
      previous = await BACKUP_STATUS.read(rootDir, stateDirName);
    } catch (error) {
      if (!(error instanceof BackupError)) throw error;
      // A damaged status is replaced whole by this attempt's.
      previous = null;
    }
    const status: BackupStatus = {
      schema: 1,
      lastAttemptAt: attempt.at,
      lastSuccessAt: attempt.failureCode === undefined ? attempt.at : previous?.lastSuccessAt ?? null,
      lastFailure: attempt.failureCode === undefined ? previous?.lastFailure ?? null : { at: attempt.at, code: attempt.failureCode }
    };
    const file = BACKUP_STATUS.file(rootDir, stateDirName);
    await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    const temporary = `${file}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, `${JSON.stringify(status, null, 2)}\n`, { encoding: "utf8", mode: 0o644, flag: "wx" });
      await rename(temporary, file);
    } finally {
      await rm(temporary, { force: true });
    }
    return status;
  }
};
