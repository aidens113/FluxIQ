/** What one connection hears. Each handler is optional; `close` is called once. */
export type ComputeSocketHandlers = {
  text(message: string): void;
  binary(chunk: Buffer): void;
  pong(): void;
  close(code: number, reason: string): void;
};

/**
 * One message connection, control or data: a WebSocket in production and an in-memory pair in
 * tests. `sendBinary` resolves once the bytes were taken by the transport (TCP's own backpressure),
 * and `pause` stops reading so a slow receiver slows its sender.
 */
export interface ComputeSocket {
  readonly open: boolean;
  listen(handlers: Partial<ComputeSocketHandlers>): void;
  sendText(message: string): void;
  sendBinary(chunk: Buffer): Promise<void>;
  ping(): void;
  pause(): void;
  resume(): void;
  close(code: number, reason: string): void;
}
