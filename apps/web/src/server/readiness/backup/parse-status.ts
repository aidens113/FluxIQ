import type { BackupStatusRead } from "./status";

const isTime = (value: unknown): value is string => typeof value === "string" && Number.isFinite(Date.parse(value));

/** Accepts only the documented shape; anything else is `unreadable`, never guessed at. */
export function parseBackupStatus(text: string): BackupStatusRead {
  let value: unknown;
  try { value = JSON.parse(text); } catch { return { kind: "unreadable" }; }
  if (typeof value !== "object" || value === null) return { kind: "unreadable" };
  const { schema, lastAttemptAt, lastSuccessAt, lastFailure } = value as Record<string, unknown>;
  if (schema !== 1 || !isTime(lastAttemptAt) || !(lastSuccessAt === null || isTime(lastSuccessAt))) return { kind: "unreadable" };
  if (lastFailure !== null) {
    if (typeof lastFailure !== "object" || lastFailure === undefined) return { kind: "unreadable" };
    const failure = lastFailure as Record<string, unknown>;
    if (!isTime(failure.at) || typeof failure.code !== "string") return { kind: "unreadable" };
    return { kind: "status", status: { schema: 1, lastAttemptAt, lastSuccessAt, lastFailure: { at: failure.at, code: failure.code } } };
  }
  return { kind: "status", status: { schema: 1, lastAttemptAt, lastSuccessAt, lastFailure: null } };
}
