import type { ComputeReleaseKey } from "../credentials/index.ts";
import { computeSignatures } from "../credentials/index.ts";
import { computeFrameFields as f } from "../protocol/index.ts";

/** What `fluxiq compute join` hands the join container on its standard input: the only place the token travels. */
export type ComputeJoinEnvelope = { token: string; releaseKeys: ComputeReleaseKey[]; authority: string | null; updates: "automatic" | "manual" };

/** Reads one release key (JSON `{ keyId, publicKey }`, the public key as base64url Ed25519 SPKI). */
function releaseKey(value: unknown, where: string): ComputeReleaseKey {
  const bag = f.record(value, ["keyId", "publicKey"], where);
  const key = { keyId: f.token(bag, "keyId", where), publicKey: f.token(bag, "publicKey", where) };
  if (!computeSignatures.isPublicKey(key.publicKey)) throw f.refuse(where, "\"publicKey\" is not an Ed25519 public key");
  return key;
}

/** The join envelope's codec, and the release key file's reader. */
export const computeJoinEnvelope = Object.freeze({
  releaseKey,
  encode(envelope: ComputeJoinEnvelope): string {
    return `${JSON.stringify(envelope)}\n`;
  },
  /** The first line of the join container's standard input: an envelope, or a bare token typed by a person. */
  decode(line: string): ComputeJoinEnvelope {
    const text = line.trim();
    if (!text.startsWith("{")) return { token: text, releaseKeys: [], authority: null, updates: "automatic" };
    const bag = f.record(JSON.parse(text), ["token", "releaseKeys", "authority", "updates"], "envelope");
    return {
      token: f.text(bag, "token", "envelope"),
      releaseKeys: f.list(bag, "releaseKeys", "envelope").map((entry, index) => releaseKey(entry, `envelope.releaseKeys[${index}]`)),
      authority: f.nullableText(bag, "authority", "envelope"),
      updates: f.oneOf(bag, "updates", "envelope", ["automatic", "manual"])
    };
  }
});
