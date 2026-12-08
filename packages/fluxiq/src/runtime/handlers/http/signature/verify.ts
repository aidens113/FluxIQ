import { createHmac, timingSafeEqual } from "node:crypto";

/** How far a signature's timestamp may be from this engine's clock, either way: the replay guard. */
const SIGNATURE_SKEW_MS = 5 * 60 * 1000;

const HEX_DIGEST = /^[0-9a-f]{64}$/u;

/** The timestamp and every `v1` digest of a `FluxIQ-Signature` header, or `undefined` when it is not one. */
function readHeader(header: string): { seconds: number; digests: string[] } | undefined {
  let seconds: number | undefined;
  const digests: string[] = [];
  for (const part of header.split(",")) {
    const equals = part.indexOf("=");
    if (equals <= 0) return undefined;
    const key = part.slice(0, equals).trim();
    const value = part.slice(equals + 1).trim();
    if (key === "t") {
      if (!/^\d+$/u.test(value) || seconds !== undefined) return undefined;
      seconds = Number(value);
    } else if (key === "v1") {
      if (!HEX_DIGEST.test(value)) return undefined;
      digests.push(value);
    }
  }
  return seconds === undefined || digests.length === 0 ? undefined : { seconds, digests };
}

/**
 * True when `header` is a `FluxIQ-Signature` over `rawBody` made with `secret`, and its timestamp
 * is within five minutes of `nowMs`. Digests are compared in constant time; any one `v1` that
 * matches is enough, so a sender may sign with an old and a new secret while rotating.
 */
export function verifyHandOffSignature(secret: string, header: string | null | undefined, rawBody: string, nowMs: number): boolean {
  if (typeof header !== "string") return false;
  const read = readHeader(header);
  if (read === undefined || Math.abs(nowMs - read.seconds * 1000) > SIGNATURE_SKEW_MS) return false;
  const expected = createHmac("sha256", secret).update(`${read.seconds}.${rawBody}`, "utf8").digest();
  return read.digests.some((digest) => timingSafeEqual(Buffer.from(digest, "hex"), expected));
}
