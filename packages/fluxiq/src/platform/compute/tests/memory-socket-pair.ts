import type { ComputeSocket, ComputeSocketHandlers } from "../channel/index.ts";

/** One end of an in-memory connection; everything sent is delivered to the other end on a later tick, in order. */
export class MemorySocket implements ComputeSocket {
  peer: MemorySocket | null = null;
  open = true;
  /** Every text message this end sent, for tests that read what crossed the wire. */
  readonly sentText: string[] = [];
  readonly closes: { code: number; reason: string }[] = [];
  answerPings = true;
  private handlers: Partial<ComputeSocketHandlers> = {};
  private backlog: (() => void)[] = [];
  private listening = false;

  listen(handlers: Partial<ComputeSocketHandlers>): void {
    this.handlers = handlers;
    if (this.listening) return;
    this.listening = true;
    const backlog = this.backlog;
    this.backlog = [];
    for (const deliver of backlog) deliver();
  }

  sendText(message: string): void {
    if (!this.open) return;
    this.sentText.push(message);
    this.peer?.deliver(() => this.peer?.handlers.text?.(message));
  }

  async sendBinary(chunk: Buffer): Promise<void> {
    if (!this.open) throw new Error("closed");
    const copy = Buffer.from(chunk);
    this.peer?.deliver(() => this.peer?.handlers.binary?.(copy));
  }

  ping(): void {
    if (this.peer?.answerPings === true) this.deliver(() => this.handlers.pong?.());
  }

  pause(): void {}

  resume(): void {}

  close(code: number, reason: string): void {
    if (!this.open) return;
    this.finish(code, reason);
    this.peer?.finish(code, reason);
  }

  private finish(code: number, reason: string): void {
    if (!this.open) return;
    this.open = false;
    this.closes.push({ code, reason });
    this.deliver(() => this.handlers.close?.(code, reason));
  }

  /** Delivered in order, as TCP would: what was sent before a close still arrives before it. */
  private deliver(event: () => void): void {
    setImmediate(() => {
      if (this.listening) event();
      else this.backlog.push(event);
    });
  }
}

/** Two connected ends: what one sends, the other hears. */
export function memorySocketPair(): [MemorySocket, MemorySocket] {
  const a = new MemorySocket();
  const b = new MemorySocket();
  a.peer = b;
  b.peer = a;
  return [a, b];
}
