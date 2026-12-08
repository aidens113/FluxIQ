import { Transform } from "node:stream";
import { ComputeRefusal } from "../../model/index.ts";

/**
 * Passes bytes through and counts them. More than `maxBytes` fails the stream with a refusal: a profile
 * larger than its environment's disk is never cut short and passed on as if it were whole. `beforeEnd`
 * runs once every byte has passed and may fail the stream, so a reader never sees a clean end before the
 * program that produced the bytes has ended well.
 */
export function createByteMeter(input: { maxBytes: number; beforeEnd?: () => Promise<void> }): { stream: Transform; bytes: () => number } {
  if (!Number.isSafeInteger(input.maxBytes) || input.maxBytes < 0) throw new TypeError("Invalid profile disk allowance.");
  let bytes = 0;
  const stream = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      bytes += chunk.byteLength;
      if (bytes > input.maxBytes) callback(new ComputeRefusal("not-allowed", "The environment's profile is larger than its disk allows."));
      else callback(null, chunk);
    },
    flush(callback) {
      if (!input.beforeEnd) {
        callback();
        return;
      }
      input.beforeEnd().then(() => callback(), (error: unknown) => callback(error instanceof Error ? error : new Error(String(error))));
    }
  });
  return { stream, bytes: () => bytes };
}
