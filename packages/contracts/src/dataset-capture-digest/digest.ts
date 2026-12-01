import { sha256 } from "@noble/hashes/sha2.js";

/** Portable incremental SHA-256: retains hash state, never the accumulated source bytes. */
export function createAutomationStudioDatasetCaptureDigest(): { update(bytes: Uint8Array): void; digestHex(): string } {
  const hash = sha256.create();
  let hex: string | undefined;
  return {
    update(bytes) {
      if (hex !== undefined) throw new Error("capture.digest_finalized");
      if (!(bytes instanceof Uint8Array)) throw new TypeError("capture.invalid_digest_bytes");
      hash.update(bytes);
    },
    digestHex() {
      hex ??= Array.from(hash.digest(), (byte) => byte.toString(16).padStart(2, "0")).join("");
      return hex;
    }
  };
}
