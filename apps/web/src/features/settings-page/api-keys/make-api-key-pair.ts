// A new FluxIQ API key, made in this browser: an Ed25519 pair whose public half the panel registers
// through `POST /api/keys`, and whose private half the person copies once. The private half is never
// sent anywhere; the server keeps only the public half, exactly as with a key `fluxiq init` makes.

import { toBase64url } from "./to-base64url";

/** `secret`: the private key in the SDK's one-line `fxkey1.<base64url PKCS#8>` form. `publicKey`: base64url SPKI DER. */
export type ApiKeyPair = { publicKey: string; secret: string };

/** The pair, or null where this browser cannot make Ed25519 keys (the person can still add a key they made). */
export async function makeApiKeyPair(subtle: SubtleCrypto | undefined = globalThis.crypto?.subtle): Promise<ApiKeyPair | null> {
  if (!subtle) return null;
  let pair: CryptoKeyPair;
  try {
    pair = (await subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
  } catch (error) {
    // A browser without Ed25519 in Web Crypto refuses the algorithm by name; the caller offers the other way in.
    // Any other failure is not "unsupported", so it is thrown for the caller to report.
    if (error instanceof DOMException && error.name === "NotSupportedError") return null;
    throw error;
  }
  const [spki, pkcs8] = await Promise.all([subtle.exportKey("spki", pair.publicKey), subtle.exportKey("pkcs8", pair.privateKey)]);
  return { publicKey: toBase64url(spki), secret: `fxkey1.${toBase64url(pkcs8)}` };
}
