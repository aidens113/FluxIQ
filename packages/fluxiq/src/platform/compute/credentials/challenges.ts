import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/** How long a challenge may be answered: two minutes (design section 4). */
const CHALLENGE_LIFETIME_MS = 2 * 60 * 1000;
const RANDOM_BYTES = 16;
const EXPIRY_BYTES = 8;
const MAC_BYTES = 32;

/**
 * Stateless challenges (L4): a nonce is a random value, its expiry and a MAC over both under a
 * process secret, so issuing one stores nothing and an unauthenticated caller cannot fill a table.
 * A nonce is recorded (`ComputeHostRegistry.consumeNonce`) only when a valid signature uses it.
 */
export class ComputeChallenges {
  private readonly secret: Buffer;
  private readonly now: () => number;

  constructor(options: { secret?: Buffer; now?: () => number } = {}) {
    this.secret = options.secret ?? randomBytes(32);
    this.now = options.now ?? Date.now;
  }

  issue(): { nonce: string; expiresAtMs: number } {
    const expiresAtMs = this.now() + CHALLENGE_LIFETIME_MS;
    const body = Buffer.alloc(RANDOM_BYTES + EXPIRY_BYTES);
    randomBytes(RANDOM_BYTES).copy(body, 0);
    body.writeBigUInt64BE(BigInt(expiresAtMs), RANDOM_BYTES);
    return { nonce: Buffer.concat([body, this.mac(body)]).toString("base64url"), expiresAtMs };
  }

  /** The nonce's expiry when this process issued it and it has not expired; null otherwise. */
  verify(nonce: string): number | null {
    const raw = Buffer.from(nonce, "base64url");
    if (raw.length !== RANDOM_BYTES + EXPIRY_BYTES + MAC_BYTES || raw.toString("base64url") !== nonce) return null;
    const body = raw.subarray(0, RANDOM_BYTES + EXPIRY_BYTES);
    if (!timingSafeEqual(raw.subarray(RANDOM_BYTES + EXPIRY_BYTES), this.mac(body))) return null;
    const expiresAtMs = Number(body.readBigUInt64BE(RANDOM_BYTES));
    return expiresAtMs > this.now() ? expiresAtMs : null;
  }

  private mac(body: Buffer): Buffer {
    return createHmac("sha256", this.secret).update("fluxiq.compute.challenge.v1").update(body).digest();
  }
}
