import { createDecipheriv } from "node:crypto";
import { Transform } from "node:stream";
import { PROFILE_CHUNK_BYTES, profileChunkNonce } from "./chunk-nonce.ts";

const TAG_BYTES = 16;
const SEALED_CHUNK_BYTES = PROFILE_CHUNK_BYTES + TAG_BYTES;

/**
 * Turns an archive's chunks (everything after its header) back into the profile's plaintext. A chunk's
 * plaintext is pushed only after its tag verified, so nothing unauthenticated is ever forwarded. A
 * chunk out of order, from another archive, flagged wrongly, or missing at the end fails the stream.
 */
export function createProfileArchiveDecryptor(input: { headerDigest: Buffer; dataKey: Buffer; noncePrefix: Buffer }): Transform {
  const key = Buffer.from(input.dataKey);
  const prefix = Buffer.from(input.noncePrefix);
  let pending: Buffer[] = [];
  let pendingBytes = 0;
  let counter = 0;

  const open = (sealed: Buffer, last: boolean): Buffer => {
    try {
      const decipher = createDecipheriv("aes-256-gcm", key, profileChunkNonce(prefix, counter, last));
      decipher.setAAD(input.headerDigest);
      decipher.setAuthTag(sealed.subarray(sealed.byteLength - TAG_BYTES));
      const plain = Buffer.concat([decipher.update(sealed.subarray(0, sealed.byteLength - TAG_BYTES)), decipher.final()]);
      counter += 1;
      return plain;
    } catch (error) {
      throw new Error("The saved profile failed its integrity check: it was changed, cut short or put together from other archives.", { cause: error });
    }
  };
  const take = (): Buffer => {
    const joined = pending.length === 1 ? pending[0]! : Buffer.concat(pending);
    const sealed = joined.subarray(0, SEALED_CHUNK_BYTES);
    const rest = joined.subarray(SEALED_CHUNK_BYTES);
    pending = rest.byteLength > 0 ? [rest] : [];
    pendingBytes = rest.byteLength;
    return sealed;
  };

  return new Transform({
    transform(data: Buffer, _encoding, callback) {
      try {
        const bytes = Buffer.isBuffer(data) ? data : Buffer.from(data);
        pending.push(bytes);
        pendingBytes += bytes.byteLength;
        // Only a chunk with more bytes after it can be a not-last chunk; the final one waits for the end.
        while (pendingBytes > SEALED_CHUNK_BYTES) this.push(open(take(), false));
        callback();
      } catch (error) {
        callback(error as Error);
      }
    },
    flush(callback) {
      try {
        const rest = pending.length === 0 ? Buffer.alloc(0) : Buffer.concat(pending);
        pending = [];
        pendingBytes = 0;
        if (rest.byteLength < TAG_BYTES) throw new Error("The saved profile failed its integrity check: it ends before its final chunk.");
        this.push(open(rest, true));
        callback();
      } catch (error) {
        callback(error as Error);
      } finally {
        key.fill(0);
      }
    },
    destroy(error, callback) {
      key.fill(0);
      callback(error);
    }
  });
}
