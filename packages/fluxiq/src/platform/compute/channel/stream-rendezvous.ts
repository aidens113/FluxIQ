import { randomBytes } from "node:crypto";
import { ComputeRefusal } from "../model/index.ts";
import type { ComputeSocket } from "./websocket/index.ts";

type Pending = { hostId: string; resolve(socket: ComputeSocket): void; reject(error: Error): void };

/** One expected data connection: its id, the connection once the host dialled it, and how to give up on it. */
export type ComputeExpectedStream = { streamId: string; connected: Promise<ComputeSocket>; cancel(reason: string): void };

/**
 * Data-stream rendezvous (B10). Core names a fresh random stream id in the call that asks for a
 * stream; the host dials it on a data connection. An id is single-use and bound to the host it was
 * issued to: another host, or a second dial, is refused. Open data connections are kept per host so
 * revocation closes them all at once.
 */
export class ComputeStreamRendezvous {
  private readonly pending = new Map<string, Pending>();
  private readonly open = new Map<string, Set<ComputeSocket>>();

  expect(hostId: string): ComputeExpectedStream {
    const streamId = randomBytes(24).toString("base64url");
    let settle: Pending | undefined;
    const connected = new Promise<ComputeSocket>((resolve, reject) => {
      settle = { hostId, resolve, reject };
    });
    connected.catch(() => {
      /* best-effort: whoever awaits `connected` receives this rejection itself; this only keeps an abandoned one from being unhandled */
    });
    this.pending.set(streamId, settle!);
    return {
      streamId,
      connected,
      cancel: (reason) => {
        const entry = this.pending.get(streamId);
        if (entry === undefined) return;
        this.pending.delete(streamId);
        entry.reject(new ComputeRefusal("not-found", reason));
      }
    };
  }

  /** Hands an authenticated data connection to whoever expects it; false when the id is unknown, used or another host's. */
  claim(streamId: string, hostId: string, socket: ComputeSocket): boolean {
    const entry = this.pending.get(streamId);
    if (entry === undefined || entry.hostId !== hostId) return false;
    this.pending.delete(streamId);
    const sockets = new Set([...(this.open.get(hostId) ?? [])].filter((candidate) => candidate.open));
    sockets.add(socket);
    this.open.set(hostId, sockets);
    entry.resolve(socket);
    return true;
  }

  /** Closes every data connection of the host and refuses its pending streams. */
  closeHost(hostId: string, code: number, reason: string): void {
    for (const [streamId, entry] of this.pending) {
      if (entry.hostId !== hostId) continue;
      this.pending.delete(streamId);
      entry.reject(new ComputeRefusal("host-offline", reason));
    }
    for (const socket of this.open.get(hostId) ?? []) socket.close(code, reason);
    this.open.delete(hostId);
  }
}
