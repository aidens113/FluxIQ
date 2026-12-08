import { BackupError } from "./backup-error.ts";
import type { BackupManifest, BackupManifestEntry } from "./types.ts";

const SHA256 = /^[a-f0-9]{64}$/u;

/**
 * Reads an archive's manifest and refuses one a restore could not write
 * safely: every path is relative, `/`-separated, without `.`, `..` or empty
 * segments, a backslash or a control character, and named once; no path is
 * both a file and the folder of another. A restore also checks that each
 * resolved path stays inside the folder it writes.
 */
export function parseBackupManifest(text: string): BackupManifest {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw invalid("its manifest is not JSON");
  }
  const row = value as Partial<Record<keyof BackupManifest, unknown>> | null;
  if (!row || typeof row !== "object" || row.kind !== "fluxiq.backup" || row.schema !== 1) throw invalid("its manifest is not a FluxIQ backup manifest");
  if (typeof row.createdAt !== "string" || Number.isNaN(Date.parse(row.createdAt))) throw invalid("its manifest has no creation time");
  if (row.consistency !== "stopped" && row.consistency !== "live") throw invalid("its manifest does not say how the snapshot was taken");
  if (!Array.isArray(row.entries)) throw invalid("its manifest lists no files");
  const entries = row.entries.map(entry);
  refuseClashes(entries);
  const keyring = row.keyring === null ? null : sized(row.keyring, "keyring");
  return { kind: "fluxiq.backup", schema: 1, createdAt: row.createdAt, consistency: row.consistency, entries, keyring };
}

function entry(value: unknown): BackupManifestEntry {
  const row = value as Partial<Record<keyof BackupManifestEntry, unknown>> | null;
  if (!row || typeof row !== "object" || typeof row.path !== "string" || typeof row.sqlite !== "boolean") throw invalid("a manifest entry is malformed");
  refuseUnsafePath(row.path);
  const { size, sha256 } = sized(row, row.path);
  return { path: row.path, size, sha256, sqlite: row.sqlite };
}

function sized(value: unknown, subject: string): { size: number; sha256: string } {
  const row = value as { size?: unknown; sha256?: unknown } | null;
  if (!row || typeof row !== "object" || typeof row.size !== "number" || !Number.isSafeInteger(row.size) || row.size < 0 || typeof row.sha256 !== "string" || !SHA256.test(row.sha256)) {
    throw invalid(`the manifest's size or hash for ${JSON.stringify(subject)} is malformed`);
  }
  return { size: row.size, sha256: row.sha256 };
}

function refuseUnsafePath(value: string): void {
  // eslint-disable-next-line no-control-regex
  const unsafe = value.length === 0 || value.includes("\\") || /[\u0000-\u001f]/u.test(value) || value.startsWith("/");
  if (unsafe || value.split("/").some((segment) => segment === "" || segment === "." || segment === "..")) {
    throw invalid(`the manifest names an unsafe path ${JSON.stringify(value)}`);
  }
}

function refuseClashes(entries: readonly BackupManifestEntry[]): void {
  const files = new Set<string>();
  const folders = new Set<string>();
  for (const { path } of entries) {
    if (files.has(path) || folders.has(path)) throw invalid(`the manifest names ${JSON.stringify(path)} twice`);
    files.add(path);
    const segments = path.split("/");
    for (let index = 1; index < segments.length; index += 1) folders.add(segments.slice(0, index).join("/"));
  }
  for (const folder of folders) {
    if (files.has(folder)) throw invalid(`the manifest names ${JSON.stringify(folder)} as a file and as a folder`);
  }
}

function invalid(reason: string): BackupError {
  return new BackupError("backup.archive_invalid", `The archive is not a valid backup: ${reason}.`);
}
