import type { Duplex } from "node:stream";
import { COMPUTE_MAX_CONTROL_FRAME_BYTES } from "../../protocol/index.ts";
import type { ComputeSocket, ComputeSocketHandlers } from "./types.ts";
import { webSocketFrames } from "./websocket-frames.ts";

const OPCODE = { text: 1, binary: 2, close: 8, ping: 9, pong: 10 } as const;
/** A close frame is given this long to flush before the socket is destroyed. */
const CLOSE_FLUSH_MS = 1000;

/**
 * One RFC 6455 connection over an upgraded socket, either end. Every frame is whole (no
 * fragmentation is used); a frame larger than a control frame may be closes the connection with
 * 1009 before its payload is buffered, and a fragmented one with 1003. Writes respect the socket's
 * backpressure: `sendBinary` resolves once the socket drained.
 */
export class ComputeWebSocket implements ComputeSocket {
  private buffer: Buffer = Buffer.alloc(0);
  private handlers: Partial<ComputeSocketHandlers> = {};
  private closed = false;
  private notified = false;
  private listening = false;
  /** Set by `pause`: frames already read are held, not handed on, until `resume`. */
  private paused = false;
  private dispatching = false;
  private ended: { code: number; reason: string } | null = null;

  /** Nothing is read until `listen`, so no frame that arrived with the handshake is lost. */
  constructor(private readonly socket: Duplex, private readonly role: "client" | "server", private head: Buffer = Buffer.alloc(0)) {
    socket.pause();
    socket.on("data", (chunk: Buffer) => this.accept(chunk));
    socket.on("end", () => this.finish(1006, "connection ended"));
    socket.on("close", () => this.finish(1006, "connection closed"));
    socket.on("error", () => this.finish(1006, "connection failed"));
  }

  get open(): boolean {
    return !this.closed;
  }

  listen(handlers: Partial<ComputeSocketHandlers>): void {
    this.handlers = handlers;
    if (this.listening) return;
    this.listening = true;
    if (this.ended !== null) {
      this.notify();
      return;
    }
    const head = this.head;
    this.head = Buffer.alloc(0);
    if (head.length > 0) this.accept(head);
    if (!this.paused) this.socket.resume();
  }

  sendText(message: string): void {
    this.write(OPCODE.text, Buffer.from(message, "utf8"));
  }

  sendBinary(chunk: Buffer): Promise<void> {
    if (this.closed) return Promise.reject(new Error("The connection is closed."));
    if (this.write(OPCODE.binary, chunk)) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const drained = (): void => {
        this.socket.off("close", gone);
        resolve();
      };
      const gone = (): void => {
        this.socket.off("drain", drained);
        reject(new Error("The connection closed while sending."));
      };
      this.socket.once("drain", drained);
      this.socket.once("close", gone);
    });
  }

  ping(): void {
    this.write(OPCODE.ping, Buffer.alloc(0));
  }

  /**
   * Stops handing frames on: frames that arrived in the same read as the last one handed on are held
   * as well, so a handler that hands the connection to its next reader loses nothing in between.
   */
  pause(): void {
    this.paused = true;
    this.socket.pause();
  }

  resume(): void {
    this.paused = false;
    if (!this.listening) return;
    this.dispatch();
    if (!this.paused && !this.closed) this.socket.resume();
  }

  close(code: number, reason: string): void {
    if (this.closed) return;
    const reasonBytes = Buffer.from(reason, "utf8").subarray(0, 123);
    const payload = Buffer.alloc(2 + reasonBytes.length);
    payload.writeUInt16BE(code, 0);
    reasonBytes.copy(payload, 2);
    this.write(OPCODE.close, payload);
    const timer = setTimeout(() => this.socket.destroy(), CLOSE_FLUSH_MS);
    timer.unref();
    this.socket.end(() => {
      clearTimeout(timer);
      this.socket.destroy();
    });
    this.finish(code, reason);
  }

  private write(opcode: number, payload: Buffer): boolean {
    if (this.closed) return false;
    return this.socket.write(webSocketFrames.encode(opcode, payload, this.role === "client"));
  }

  private accept(chunk: Buffer): void {
    if (this.closed) return;
    this.buffer = this.buffer.length === 0 ? chunk : Buffer.concat([this.buffer, chunk]);
    this.dispatch();
  }

  /** Hands on every whole frame held, until the connection pauses or closes; one pass at a time. */
  private dispatch(): void {
    if (this.dispatching) return;
    this.dispatching = true;
    try {
      this.dispatchFrames();
    } finally {
      this.dispatching = false;
    }
  }

  private dispatchFrames(): void {
    while (!this.closed && !this.paused) {
      const read = webSocketFrames.read(this.buffer, COMPUTE_MAX_CONTROL_FRAME_BYTES);
      if (read.kind === "incomplete") return;
      if (read.kind === "too-large") {
        this.close(1009, "frame too large");
        return;
      }
      this.buffer = this.buffer.subarray(read.frame.bytesRead);
      if (!read.frame.fin || read.frame.opcode === 0) {
        this.close(1003, "fragmented frames are not used");
        return;
      }
      this.take(read.frame.opcode, read.frame.payload);
    }
  }

  private take(opcode: number, payload: Buffer): void {
    switch (opcode) {
      case OPCODE.text:
        this.handlers.text?.(payload.toString("utf8"));
        return;
      case OPCODE.binary:
        this.handlers.binary?.(payload);
        return;
      case OPCODE.ping:
        this.write(OPCODE.pong, payload);
        return;
      case OPCODE.pong:
        this.handlers.pong?.();
        return;
      case OPCODE.close:
        this.close(payload.length >= 2 ? payload.readUInt16BE(0) : 1000, payload.subarray(2).toString("utf8"));
        return;
      default:
        this.close(1003, "unknown frame");
    }
  }

  private finish(code: number, reason: string): void {
    this.closed = true;
    this.buffer = Buffer.alloc(0);
    this.ended ??= { code, reason };
    if (this.listening) this.notify();
  }

  private notify(): void {
    if (this.notified || this.ended === null) return;
    this.notified = true;
    this.handlers.close?.(this.ended.code, this.ended.reason);
  }
}
