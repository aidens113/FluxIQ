/** `<FluxIQ root>/platform/backup/status.json`, written by the backup worker. */
export type BackupStatus = {
  schema: 1;
  lastAttemptAt: string;
  lastSuccessAt: string | null;
  lastFailure: { at: string; code: string } | null;
};

/** What reading that file found: no worker has written one, an unusable file, or its content. */
export type BackupStatusRead = { kind: "missing" } | { kind: "unreadable" } | { kind: "status"; status: BackupStatus };
