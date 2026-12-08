import { createHash } from "node:crypto";
import { Duplex, Readable } from "node:stream";
import { computeFrameCodec } from "../protocol/index.ts";
import { COMPUTE_CLOSE } from "./close-codes.ts";
import type { ComputeSocket } from "./websocket/index.ts";

/** Bytes per binary frame on a data connection; well under a frame's largest size. */
const CHUNK_BYTES = 256 * 1024;

type StreamEnd = { bytes: number; sha256: string };

function receive(socket: ComputeSocket, options: { streamId: string; maxBytes: number }): Readable {
  const hash = createHash("sha256");
  let bytes = 0;
  let ended = false;
  const readable = new Readable({
    read: () => socket.resume(),
    destroy: (error, callback) => {
      if (!ended) socket.close(COMPUTE_CLOSE.violation, "stream abandoned");
      callback(error);
    }
  });
  const fail = (message: string): void => {
    ended = true;
    socket.close(COMPUTE_CLOSE.violation, "stream refused");
    readable.destroy(new Error(message));
  };
  socket.listen({
    binary: (chunk) => {
      if (ended) return;
      bytes += chunk.length;
      if (bytes > options.maxBytes) {
        fail("The stream is larger than its limit; it was refused, not cut short.");
        return;
      }
      hash.update(chunk);
      if (!readable.push(chunk)) socket.pause();
    },
    text: (message) => {
      if (ended) return;
      let frame;
      try {
        frame = computeFrameCodec.decode(message);
      } catch (error) {
        fail(error instanceof Error ? error.message : "The stream sent an unreadable frame.");
        return;
      }
      if (frame.kind !== "stream.end" || frame.streamId !== options.streamId) {
        fail("The stream sent something other than its end.");
        return;
      }
      if (!frame.ok) {
        fail("The sender reported the stream failed.");
        return;
      }
      if (frame.bytes !== bytes || frame.sha256 !== hash.digest("hex")) {
        fail("The stream's length or digest did not match what arrived.");
        return;
      }
      ended = true;
      readable.push(null);
      socket.close(COMPUTE_CLOSE.normal, "stream complete");
    },
    close: () => {
      if (!ended) {
        ended = true;
        readable.destroy(new Error("The stream's connection closed before the stream ended."));
      }
    }
  });
  return readable;
}

async function send(socket: ComputeSocket, source: Readable, options: { streamId: string; maxBytes: number }): Promise<StreamEnd> {
  const hash = createHash("sha256");
  let bytes = 0;
  const end = (ok: boolean): StreamEnd => {
    const sha256 = hash.copy().digest("hex");
    if (socket.open) socket.sendText(computeFrameCodec.encode({ v: 1, kind: "stream.end", streamId: options.streamId, ok, bytes, sha256 }));
    return { bytes, sha256 };
  };
  // The sender reads nothing but a close; a connection handed over paused must still hear it.
  socket.resume();
  try {
    for await (const piece of source) {
      const chunk = Buffer.isBuffer(piece) ? piece : Buffer.from(piece as Uint8Array);
      for (let offset = 0; offset < chunk.length; offset += CHUNK_BYTES) {
        const part = chunk.subarray(offset, offset + CHUNK_BYTES);
        bytes += part.length;
        if (bytes > options.maxBytes) throw new Error("The stream is larger than its limit; it was refused, not cut short.");
        hash.update(part);
        await socket.sendBinary(part);
      }
    }
  } catch (error) {
    end(false);
    socket.close(COMPUTE_CLOSE.normal, "stream failed");
    throw error;
  }
  return end(true);
}

function duplex(socket: ComputeSocket): Duplex {
  const stream = new Duplex({
    read: () => socket.resume(),
    write: (chunk: Buffer, _encoding, callback) => {
      socket.sendBinary(chunk).then(() => callback(), callback);
    },
    final: (callback) => {
      socket.close(COMPUTE_CLOSE.normal, "stream complete");
      callback();
    },
    destroy: (error, callback) => {
      socket.close(COMPUTE_CLOSE.normal, "stream closed");
      callback(error);
    }
  });
  socket.listen({
    binary: (chunk) => {
      if (!stream.push(chunk)) socket.pause();
    },
    close: () => stream.push(null)
  });
  return stream;
}

/**
 * Byte streams over one data connection each: `receive` and `send` for a profile (binary frames,
 * then a `stream.end` with the length and SHA-256, acted on only after `ok`), `duplex` for a
 * viewer. A stream larger than its limit is refused, never cut short silently.
 */
export const computeStreamPipes = Object.freeze({ receive, send, duplex });
