/** Plaintext bytes in every chunk but the final one, which holds the rest (0 bytes for an empty profile). */
export const PROFILE_CHUNK_BYTES = 1024 * 1024;

/**
 * One chunk's 12-byte AES-GCM nonce in the STREAM construction: the archive's random 7-byte prefix, the
 * chunk's counter (4 bytes, big-endian) and a final-chunk flag (1 byte). The counter stops reordering, and
 * the flag stops truncation at a chunk boundary.
 */
export function profileChunkNonce(prefix: Buffer, counter: number, last: boolean): Buffer {
  if (prefix.byteLength !== 7) throw new TypeError("Invalid profile nonce prefix.");
  if (!Number.isSafeInteger(counter) || counter < 0 || counter > 0xffff_ffff) throw new RangeError("The profile has more chunks than its format can number.");
  const nonce = Buffer.alloc(12);
  prefix.copy(nonce, 0);
  nonce.writeUInt32BE(counter, 7);
  nonce.writeUInt8(last ? 1 : 0, 11);
  return nonce;
}
