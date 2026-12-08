import { COMPUTE_MAX_CONTROL_FRAME_BYTES } from "../../protocol/index.ts";

/** A request, its answer, a piece of a byte stream, and a stream's end. */
export const LINK_FRAME = Object.freeze({ request: 1, answer: 2, data: 3, end: 4 });

export type ComputeLinkFrame = { type: number; payload: Buffer };

const HEADER_BYTES = 5;

/**
 * The agent-executor link's framing over a Unix socket: one type byte, a 4-byte length, the payload.
 * A frame larger than a control frame may be, or of an unknown type, is a broken link.
 */
export const computeLinkFrames = Object.freeze({
  encode(type: number, payload: Buffer): Buffer {
    const header = Buffer.alloc(HEADER_BYTES);
    header[0] = type;
    header.writeUInt32BE(payload.length, 1);
    return Buffer.concat([header, payload]);
  },
  json(type: number, value: unknown): Buffer {
    return computeLinkFrames.encode(type, Buffer.from(JSON.stringify(value), "utf8"));
  },
  /** A reader that hands each whole frame to `onFrame`; it throws on a frame no side ever writes. */
  reader(onFrame: (frame: ComputeLinkFrame) => void): (chunk: Buffer) => void {
    let buffer: Buffer = Buffer.alloc(0);
    return (chunk) => {
      buffer = buffer.length === 0 ? chunk : Buffer.concat([buffer, chunk]);
      while (buffer.length >= HEADER_BYTES) {
        const type = buffer[0]!;
        const length = buffer.readUInt32BE(1);
        if (type < LINK_FRAME.request || type > LINK_FRAME.end || length > COMPUTE_MAX_CONTROL_FRAME_BYTES) throw new Error("The executor link sent a frame it never writes.");
        if (buffer.length < HEADER_BYTES + length) return;
        const payload = Buffer.from(buffer.subarray(HEADER_BYTES, HEADER_BYTES + length));
        buffer = buffer.subarray(HEADER_BYTES + length);
        onFrame({ type, payload });
      }
    };
  }
});
