import { createHash } from "node:crypto";
import { KeySessionError, decodeKeyValue } from "../model/index.ts";

/** The SHA-256 digest the key store keeps for a session bearer (`fxs1.<32 bytes>`); anything else is refused. */
export function keySessionTokenDigest(token: string): string {
  if (typeof token !== "string" || !token.startsWith("fxs1.")) throw new KeySessionError("key.unauthorized");
  try {
    decodeKeyValue(token.slice(5), 32);
  } catch {
    throw new KeySessionError("key.unauthorized");
  }
  return createHash("sha256").update(token, "utf8").digest("hex");
}
