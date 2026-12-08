import { createHash, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";

export type MonitoringAuthorization = "not-enabled" | "unavailable" | "denied" | "allowed";

const digest = (value: string) => createHash("sha256").update(value, "utf8").digest();

/**
 * The monitoring route's bearer check. Off (the route does not exist) without a token file; the
 * file's content is the token. Compared as digests in constant time; the token is never logged.
 */
export async function authorizeMonitoringRequest(input: { tokenFile: string | undefined; authorization: string | null }): Promise<MonitoringAuthorization> {
  if (!input.tokenFile?.trim()) return "not-enabled";
  let token: string;
  try {
    token = (await readFile(input.tokenFile.trim(), "utf8")).trim();
  } catch {
    return "unavailable";
  }
  if (token.length === 0) return "unavailable";
  const presented = /^Bearer (\S+)$/u.exec(input.authorization ?? "")?.[1];
  if (presented === undefined) return "denied";
  return timingSafeEqual(digest(presented), digest(token)) ? "allowed" : "denied";
}
