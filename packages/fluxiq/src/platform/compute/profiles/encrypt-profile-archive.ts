import { createCipheriv } from "node:crypto";
import { Transform } from "node:stream";
import { ComputeRefusal } from "../model/index.ts";
import { PROFILE_CHUNK_BYTES, profileChunkNonce } from "./chunk-nonce.ts";

/**
 * Turns a profile's plaintext into an archive: the header first, then AES-256-GCM chunks of
 * `PROFILE_CHUNK_BYTES` (the STREAM construction, `chunk-nonce.ts`), each sealed with the header's digest
 * as additional data. The final chunk carries the last flag and is written even when it is empty. More
 * plaintext than `maxBytes` fails the stream with a refusal; nothing is cut short. The encryptor keeps its
 * own copy of the data key and zeroes it when it ends.
 */
export function createProfileArchiveEncryptor(input: { header: Buffer; headerDigest: Buffer; dataKey: Buffer; noncePrefix: Buffer; maxBytes: number }): Transform {
  if (!Number.isSafeInteger(input.maxBytes) || input.maxBytes < 0) throw new TypeError("Invalid profile disk allowance.");
  const key = Buffer.from(input.dataKey);
  const prefix = Buffer.from(input.noncePrefix);
  let pending: Buffer[] = [];
  let pendingBytes = 0;
  let plaintextBytes = 0;
  let counter = 0;
  let headerWritten = false;

  const seal = (plain: Buffer, last: boolean): Buffer => {
    const cipher = createCipheriv("aes-256-gcm", key, profileChunkNonce(prefix, counter, last));
    counter += 1;
    cipher.setAAD(input.headerDigest);
    return Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
  };
  const writeHeader = (stream: Transform): void => {
    if (headerWritten) return;
    headerWritten = true;
    stream.push(input.header);
  };
  const take = (): Buffer => {
    const joined = pending.length === 1 ? pending[0]! : Buffer.concat(pending);
    const chunk = joined.subarray(0, PROFILE_CHUNK_BYTES);
    const rest = joined.subarray(PROFILE_CHUNK_BYTES);
    pending = rest.byteLength > 0 ? [rest] : [];
    pendingBytes = rest.byteLength;
    return chunk;
  };

  return new Transform({
    transform(data: Buffer, _encoding, callback) {
      try {
        const bytes = Buffer.isBuffer(data) ? data : Buffer.from(data);
        plaintextBytes += bytes.byteLength;
        if (plaintextBytes > input.maxBytes) throw new ComputeRefusal("not-allowed", "The environment's profile is larger than its disk allows, so it was not saved.");
        writeHeader(this);
        pending.push(bytes);
        pendingBytes += bytes.byteLength;
        // A full chunk is sealed as not-last only once more bytes follow it, so the final chunk is always flagged.
        while (pendingBytes > PROFILE_CHUNK_BYTES) this.push(seal(take(), false));
        callback();
      } catch (error) {
        callback(error as Error);
      }
    },
    flush(callback) {
      try {
        writeHeader(this);
        const rest = pending.length === 0 ? Buffer.alloc(0) : Buffer.concat(pending);
        pending = [];
        pendingBytes = 0;
        this.push(seal(rest, true));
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
