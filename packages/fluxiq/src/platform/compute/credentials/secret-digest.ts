import { createHash } from "node:crypto";

/** The lowercase hex SHA-256 of a secret's text: all that is ever stored of a token or a credential. */
export function computeSecretDigest(secret: string): string {
  return createHash("sha256").update(secret, "utf8").digest("hex");
}
