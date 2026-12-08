import { COMPUTE_MAX_CONTROL_FRAME_BYTES } from "./constants.ts";
import { computeCoreCallArgs } from "./core-call-args.ts";
import { computeFrameFields as f } from "./frame-fields.ts";
import { isComputeHostCallName } from "./host-call-args.ts";
import type { ComputeFrame } from "./types.ts";

const EVENTS = ["inventory", "capacity", "health"] as const;

function decode(value: unknown): ComputeFrame {
  const head = f.record(value, ["v", "kind", "nonce", "installId", "origin", "protocol", "hostId", "facts", "counter", "signature", "streamId", "mode", "id", "call", "args", "ok", "result", "error", "event", "data", "bytes", "sha256"], "frame");
  f.exactly(head, "v", "frame", 1);
  const kind = f.oneOf(head, "kind", "frame", ["challenge", "hello", "stream", "welcome", "call", "result", "event", "stream.end"]);
  const where = `${kind} frame`;
  switch (kind) {
    case "challenge": {
      const bag = f.record(value, ["v", "kind", "nonce", "installId", "origin"], where);
      return { v: 1, kind, nonce: f.token(bag, "nonce", where), installId: f.token(bag, "installId", where), origin: f.text(bag, "origin", where) };
    }
    case "hello": {
      const bag = f.record(value, ["v", "kind", "protocol", "hostId", "facts", "counter", "signature"], where);
      return { v: 1, kind, protocol: f.count(bag, "protocol", where), hostId: f.token(bag, "hostId", where), facts: f.facts(bag["facts"], `${where}.facts`), counter: f.count(bag, "counter", where), signature: f.token(bag, "signature", where) };
    }
    case "stream": {
      const bag = f.record(value, ["v", "kind", "hostId", "streamId", "signature"], where);
      return { v: 1, kind, hostId: f.token(bag, "hostId", where), streamId: f.token(bag, "streamId", where), signature: f.token(bag, "signature", where) };
    }
    case "welcome": {
      const bag = f.record(value, ["v", "kind", "mode"], where);
      return { v: 1, kind, mode: f.oneOf(bag, "mode", where, ["full", "update-only"]) };
    }
    case "call": {
      const bag = f.record(value, ["v", "kind", "id", "call", "args"], where);
      const call = f.text(bag, "call", where);
      if (!isComputeHostCallName(call) && !computeCoreCallArgs.isName(call)) throw f.refuse(where, `"${call}" is not a known call`);
      return { v: 1, kind, id: f.token(bag, "id", where), call, args: f.present(bag, "args", where) };
    }
    case "result": {
      if (f.flag(head, "ok", where)) {
        const bag = f.record(value, ["v", "kind", "id", "ok", "result"], where);
        return { v: 1, kind, id: f.token(bag, "id", where), ok: true, result: f.present(bag, "result", where) };
      }
      const bag = f.record(value, ["v", "kind", "id", "ok", "error"], where);
      const error = f.record(bag["error"], ["code", "message"], `${where}.error`);
      return { v: 1, kind, id: f.token(bag, "id", where), ok: false, error: { code: f.text(error, "code", where), message: f.text(error, "message", where) } };
    }
    case "event": {
      const bag = f.record(value, ["v", "kind", "event", "data"], where);
      return { v: 1, kind, event: f.oneOf(bag, "event", where, EVENTS), data: f.present(bag, "data", where) };
    }
    case "stream.end": {
      const bag = f.record(value, ["v", "kind", "streamId", "ok", "bytes", "sha256"], where);
      return { v: 1, kind, streamId: f.token(bag, "streamId", where), ok: f.flag(bag, "ok", where), bytes: f.count(bag, "bytes", where), sha256: f.sha256(bag, "sha256", where) };
    }
  }
}

/**
 * The control frame codec. `decode` takes the text of one WebSocket message and refuses anything
 * larger than `COMPUTE_MAX_CONTROL_FRAME_BYTES`, anything that is not JSON, and any frame whose
 * envelope is not exactly one of `ComputeFrame`'s shapes. Call arguments, results and event data
 * stay `unknown` here: the receiver reads them with the reader for that call or event.
 */
export const computeFrameCodec = Object.freeze({
  decode(text: string): ComputeFrame {
    if (Buffer.byteLength(text, "utf8") > COMPUTE_MAX_CONTROL_FRAME_BYTES) throw f.refuse("frame", "larger than a control frame may be");
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      throw f.refuse("frame", "not JSON");
    }
    return decode(value);
  },
  encode(frame: ComputeFrame): string {
    const text = JSON.stringify(frame);
    if (Buffer.byteLength(text, "utf8") > COMPUTE_MAX_CONTROL_FRAME_BYTES) throw f.refuse("frame", "larger than a control frame may be");
    return text;
  }
});
