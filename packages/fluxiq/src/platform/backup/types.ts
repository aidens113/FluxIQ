// The backup archive's content manifest and the status file monitoring reads.

/** One file of the snapshot: its path below the data root (`/`-separated), its size and SHA-256. */
export type BackupManifestEntry = {
  path: string;
  size: number;
  sha256: string;
  /** A SQLite database, copied through SQLite's own `VACUUM INTO`, never as raw bytes. */
  sqlite: boolean;
};

/**
 * What an archive holds, written inside the encryption ahead of the files
 * (`kind`, `schema` 1). `consistency` is `stopped` when the data root was
 * claimed for the whole snapshot (no server served it), `live` when a server
 * was serving it and each database was copied by SQLite at one moment of its
 * own. `keyring` is the host keyring file carried beside the root, or null.
 */
export type BackupManifest = {
  kind: "fluxiq.backup";
  schema: 1;
  createdAt: string;
  consistency: "stopped" | "live";
  entries: BackupManifestEntry[];
  keyring: { size: number; sha256: string } | null;
};

/**
 * `<data root>/.fluxiq/platform/backup/status.json`, rewritten by every
 * `fluxiq backup create`. `lastFailure` is the most recent failure and is kept
 * after a later success, so the last attempt failed exactly when
 * `lastFailure.at === lastAttemptAt`.
 */
export type BackupStatus = {
  schema: 1;
  lastAttemptAt: string;
  lastSuccessAt: string | null;
  lastFailure: { at: string; code: string } | null;
};

/** What `createBackup` reports: counts and sizes only. */
export type CreateBackupResult = {
  archive: string;
  createdAt: string;
  consistency: BackupManifest["consistency"];
  files: number;
  databases: number;
  bytes: number;
  archiveBytes: number;
  keyring: boolean;
};
