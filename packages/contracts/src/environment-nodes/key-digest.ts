import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";

const ALPHABET = "abcdefghijklmnopqrstuvwxyz234567";

/** The fewest bytes a key may have: as long as the digest. */
const KEY_BYTES = 32;

/**
 * SHA-256 over the length-prefixed UTF-8 parts, as lowercase unpadded RFC 4648
 * base32. With `key`, HMAC-SHA256 under that key over the same bytes, so the
 * digest cannot be worked out from the parts by anyone without the key. A key
 * has at least 32 bytes. Portable and synchronous.
 */
export function environmentNodeKeyDigest(parts: readonly string[], key?: Uint8Array): string {
  if (key !== undefined && key.byteLength < KEY_BYTES) throw new Error(`An environment node id key must be at least ${String(KEY_BYTES)} bytes.`);
  const encoder = new TextEncoder();
  const chunks = parts.map((part) => encoder.encode(part));
  const out = new Uint8Array(chunks.reduce((n, c) => n + 4 + c.length, 0));
  const view = new DataView(out.buffer);
  let at = 0;
  for (const chunk of chunks) {
    view.setUint32(at, chunk.length, false);
    out.set(chunk, at + 4);
    at += 4 + chunk.length;
  }
  const digest = key === undefined ? sha256(out) : hmac(sha256, key, out);
  let bits = 0;
  let acc = 0;
  let text = "";
  for (const byte of digest) {
    acc = (acc << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      text += ALPHABET[(acc >>> (bits - 5)) & 31];
      bits -= 5;
    }
    acc &= (1 << bits) - 1;
  }
  if (bits > 0) text += ALPHABET[(acc << (5 - bits)) & 31];
  return text;
}
