// Barrel for restoring a data root from a backup archive (HC11): reading and
// checking an archive, the restore into an empty root, and the proof that a
// restored root serves as the one backed up (`verify/`).
export * from "./read-backup-archive.ts";
export * from "./restore-backup.ts";
export * from "./verify/index.ts";
