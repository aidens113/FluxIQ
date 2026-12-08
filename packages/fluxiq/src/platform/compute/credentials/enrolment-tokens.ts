import { randomBytes } from "node:crypto";
import { computeSecretDigest } from "./secret-digest.ts";

const PREFIX = "fxct1_";
/** `fxct1_` and 32 random bytes in base64url (43 characters). */
const TOKEN_SHAPE = /^fxct1_[A-Za-z0-9_-]{43}$/u;

/** Enrolment tokens: `fxct1_<43 base64url characters>`. Only the digest is ever stored. */
export const computeEnrolmentTokens = Object.freeze({
  mint(): { token: string; digest: string } {
    const token = `${PREFIX}${randomBytes(32).toString("base64url")}`;
    return { token, digest: computeSecretDigest(token) };
  },
  /** Whether the text has a token's shape; a shape alone admits nothing. */
  looksLike(text: string): boolean {
    return TOKEN_SHAPE.test(text);
  }
});
