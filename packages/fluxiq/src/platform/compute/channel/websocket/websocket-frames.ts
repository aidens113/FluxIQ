import { randomBytes } from "node:crypto";

export type WebSocketFrame = { fin: boolean; opcode: number; payload: Buffer; bytesRead: number };
export type WebSocketFrameRead = { kind: "frame"; frame: WebSocketFrame } | { kind: "incomplete" } | { kind: "too-large" };

/** RFC 6455 payload length forms: 7 bits up to 125, then a 16-bit and a 64-bit extended length. */
const LARGEST_SHORT_FORM = 125;
const MEDIUM_MARKER = 126;
const LONG_MARKER = 127;
const LARGEST_MEDIUM_FORM = 0xffff;

function encode(opcode: number, payload: Buffer, masked: boolean): Buffer {
  const lengthBytes = payload.length <= LARGEST_SHORT_FORM ? 0 : payload.length <= LARGEST_MEDIUM_FORM ? 2 : 8;
  const header = Buffer.alloc(2 + lengthBytes + (masked ? 4 : 0));
  header[0] = 0x80 | opcode;
  const maskBit = masked ? 0x80 : 0;
  if (lengthBytes === 0) header[1] = maskBit | payload.length;
  else if (lengthBytes === 2) {
    header[1] = maskBit | MEDIUM_MARKER;
    header.writeUInt16BE(payload.length, 2);
  } else {
    header[1] = maskBit | LONG_MARKER;
    header.writeBigUInt64BE(BigInt(payload.length), 2);
  }
  if (!masked) return Buffer.concat([header, payload]);
  const mask = randomBytes(4);
  mask.copy(header, 2 + lengthBytes);
  const body = Buffer.from(payload);
  for (let index = 0; index < body.length; index += 1) body[index] = body[index]! ^ mask[index % 4]!;
  return Buffer.concat([header, body]);
}

function read(buffer: Buffer, largestPayload: number): WebSocketFrameRead {
  if (buffer.length < 2) return { kind: "incomplete" };
  const first = buffer[0]!;
  const second = buffer[1]!;
  let length = second & 0x7f;
  let offset = 2;
  if (length === MEDIUM_MARKER) {
    if (buffer.length < 4) return { kind: "incomplete" };
    length = buffer.readUInt16BE(2);
    offset = 4;
  } else if (length === LONG_MARKER) {
    if (buffer.length < 10) return { kind: "incomplete" };
    const declared = buffer.readBigUInt64BE(2);
    if (declared > BigInt(largestPayload)) return { kind: "too-large" };
    length = Number(declared);
    offset = 10;
  }
  // Judged on the declared length, so an oversized frame is refused before its payload is buffered.
  if (length > largestPayload) return { kind: "too-large" };
  const masked = (second & 0x80) !== 0;
  const maskAt = offset;
  if (masked) offset += 4;
  if (buffer.length < offset + length) return { kind: "incomplete" };
  const payload = Buffer.from(buffer.subarray(offset, offset + length));
  if (masked) {
    for (let index = 0; index < payload.length; index += 1) payload[index] = payload[index]! ^ buffer[maskAt + (index % 4)]!;
  }
  return { kind: "frame", frame: { fin: (first & 0x80) !== 0, opcode: first & 0x0f, payload, bytesRead: offset + length } };
}

/** RFC 6455 frames: a client masks what it sends, a server does not. */
export const webSocketFrames = Object.freeze({ encode, read });
