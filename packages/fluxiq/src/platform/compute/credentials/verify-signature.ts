import { createPublicKey, verify, type KeyObject } from "node:crypto";
import { computeSignedText } from "../protocol/index.ts";
import type { ComputeSignaturePurpose } from "../protocol/index.ts";

/** Every Ed25519 SPKI DER is this 12-byte header and the 32-byte key. */
const ED25519_SPKI_HEADER = Buffer.from("302a300506032b6570032100", "hex");
const ED25519_KEY_BYTES = 32;
const ED25519_SIGNATURE_BYTES = 64;

function publicKeyOf(publicKey: string): KeyObject | null {
  const der = Buffer.from(publicKey, "base64url");
  // Only the canonical spelling of exactly an Ed25519 key is read, so one key has one registered form.
  if (der.toString("base64url") !== publicKey) return null;
  if (der.length !== ED25519_SPKI_HEADER.length + ED25519_KEY_BYTES) return null;
  if (!der.subarray(0, ED25519_SPKI_HEADER.length).equals(ED25519_SPKI_HEADER)) return null;
  return createPublicKey({ key: der, format: "der", type: "spki" });
}

/** Ed25519 signatures over `computeSignedText`; a malformed key or signature is simply not valid. */
export const computeSignatures = Object.freeze({
  /** Whether the text is a canonical base64url Ed25519 SPKI public key. */
  isPublicKey(publicKey: string): boolean {
    return publicKeyOf(publicKey) !== null;
  },
  verify(publicKey: string, purpose: ComputeSignaturePurpose, fields: readonly (string | number)[], signature: string): boolean {
    const key = publicKeyOf(publicKey);
    if (key === null) return false;
    const bytes = Buffer.from(signature, "base64url");
    if (bytes.length !== ED25519_SIGNATURE_BYTES || bytes.toString("base64url") !== signature) return false;
    return verify(null, computeSignedText(purpose, fields), key, bytes);
  }
});
