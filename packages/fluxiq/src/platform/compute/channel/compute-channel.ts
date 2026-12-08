import type { Duplex, Readable } from "node:stream";
import { authenticateComputeHost } from "../credentials/index.ts";
import { ComputeRefusal } from "../model/index.ts";
import { COMPUTE_PROTOCOL_VERSION, computeFrameCodec } from "../protocol/index.ts";
import type { ComputeHostCallName, ComputeHostCalls } from "../protocol/index.ts";
import { awaitComputeAnswer } from "./await-answer.ts";
import { COMPUTE_CLOSE } from "./close-codes.ts";
import { ComputeControlSession } from "./control-session.ts";
import { computeStreamPipes } from "./stream-pipes.ts";
import { ComputeStreamRendezvous } from "./stream-rendezvous.ts";
import type { ComputeChannelOptions } from "./types.ts";
import type { ComputeSocket } from "./websocket/index.ts";

type TransferArgs = { environmentId: string; epoch: number; maxBytes: number };

/**
 * Core's side of the compute host channel: the registry of control connections, calls to hosts,
 * data-stream rendezvous and revocation. Each connection proves itself with a current credential
 * and a signature over a challenge it was just sent. A second control connection for a host that is
 * already connected is refused, both are closed and the host is marked suspect (M6).
 */
export class ComputeChannel {
  private readonly sessions = new Map<string, ComputeControlSession>();
  private readonly streams = new ComputeStreamRendezvous();

  constructor(private readonly options: ComputeChannelOptions) {}

  /** Takes a new control connection; `credential` is what followed `FluxIQ-Host` in its Authorization header. */
  async acceptControl(socket: ComputeSocket, credential: string): Promise<void> {
    const deps = this.options.credentials;
    const { nonce, expiresAtMs } = deps.challenges.issue();
    let hostId: string | null = null;
    try {
      const hello = await awaitComputeAnswer(socket, { kind: "hello", nonce, expiresAtMs, installId: deps.installId, origin: deps.origin, now: deps.now });
      hostId = hello.hostId;
      const { host, credential: stored } = await authenticateComputeHost(deps, { hostId: hello.hostId, credential, proof: { purpose: "fluxiq.compute.channel.v1", nonce, signature: hello.signature } });
      const existing = this.sessions.get(host.hostId);
      if (existing !== undefined && existing.open) {
        await deps.registry.updateHost(host.hostId, { suspectReason: "A second control connection arrived while the host was connected: its key may have been copied." });
        await deps.registry.recordActivity({ hostId: host.hostId, atMs: deps.now(), kind: "suspect", detail: "Marked suspect: a second connection arrived for a connected host. Join the host again.", ok: false });
        existing.close(COMPUTE_CLOSE.refused, "host-suspect");
        throw new ComputeRefusal("host-suspect", "A second connection for this host was refused.");
      }
      const mode = hello.protocol === COMPUTE_PROTOCOL_VERSION ? "full" : "update-only";
      await deps.registry.updateHost(host.hostId, { connection: "online", lastSeenAtMs: deps.now(), facts: hello.facts });
      const session = new ComputeControlSession(host.hostId, mode, socket, this.options, stored.expiresAtMs, (ended) => {
        this.ended(ended).catch((failure: unknown) => this.log(ended.hostId, "failed", `Recording the host's disconnection failed: ${failure instanceof Error ? failure.message : String(failure)}`));
      });
      this.sessions.set(host.hostId, session);
      socket.sendText(computeFrameCodec.encode({ v: 1, kind: "welcome", mode }));
      this.log(host.hostId, "connected", mode === "full" ? "The host connected." : "The host connected on another protocol version; only an update is allowed.");
    } catch (error) {
      this.refuse(socket, hostId, error);
    }
  }

  /**
   * Takes a data connection dialled for `streamId` (from its path). Once the host proved it and the
   * stream is handed to whoever expects it (who listens at once), Core sends `welcome`; the host sends
   * no stream byte before it, so nothing arrives while Core is still checking the proof.
   */
  async acceptStream(socket: ComputeSocket, streamId: string, credential: string): Promise<void> {
    const deps = this.options.credentials;
    const { nonce, expiresAtMs } = deps.challenges.issue();
    let hostId: string | null = null;
    try {
      const answer = await awaitComputeAnswer(socket, { kind: "stream", nonce, expiresAtMs, installId: deps.installId, origin: deps.origin, now: deps.now });
      hostId = answer.hostId;
      if (answer.streamId !== streamId) throw new ComputeRefusal("not-allowed", "The stream named another stream than the one it dialled.");
      const { host } = await authenticateComputeHost(deps, { hostId: answer.hostId, credential, proof: { purpose: "fluxiq.compute.stream.v1", streamId, nonce, signature: answer.signature } });
      if (!this.streams.claim(streamId, host.hostId, socket)) throw new ComputeRefusal("not-allowed", "That stream is unknown, used, or another host's.");
      socket.sendText(computeFrameCodec.encode({ v: 1, kind: "welcome", mode: "full" }));
    } catch (error) {
      this.refuse(socket, hostId, error);
    }
  }

  isOnline(hostId: string): boolean {
    return this.sessions.get(hostId)?.open === true;
  }

  /** Calls a connected host; refused with `host-offline` when it is not connected. */
  call<N extends ComputeHostCallName>(hostId: string, call: N, args: ComputeHostCalls[N]["args"], signal?: AbortSignal): Promise<ComputeHostCalls[N]["result"]> {
    const session = this.sessions.get(hostId);
    if (session === undefined || !session.open) return Promise.reject(new ComputeRefusal("host-offline", "Your compute host is offline."));
    return session.call(call, args, signal);
  }

  /** Asks the host to export a profile and streams it in; `result` settles with the host's own count and digest. */
  async exportProfile(hostId: string, args: TransferArgs): Promise<{ stream: Readable; result: Promise<{ bytes: number; sha256: string }> }> {
    const expected = this.streams.expect(hostId);
    const result = this.call(hostId, "profile.export", { ...args, streamId: expected.streamId });
    result.catch((error: unknown) => expected.cancel(error instanceof Error ? error.message : "The export failed."));
    const socket = await Promise.race([expected.connected, result.then(() => expected.connected)]);
    return { stream: computeStreamPipes.receive(socket, { streamId: expected.streamId, maxBytes: args.maxBytes }), result };
  }

  /** Streams a profile into the host; resolves once the host wrote it and its count matches what was sent. */
  async importProfile(hostId: string, args: TransferArgs, source: Readable): Promise<{ bytes: number }> {
    const expected = this.streams.expect(hostId);
    const result = this.call(hostId, "profile.import", { ...args, streamId: expected.streamId });
    result.catch((error: unknown) => expected.cancel(error instanceof Error ? error.message : "The import failed."));
    const socket = await expected.connected;
    const sent = await computeStreamPipes.send(socket, source, { streamId: expected.streamId, maxBytes: args.maxBytes });
    const answered = await result;
    if (answered.bytes !== sent.bytes) throw new ComputeRefusal("invalid-request", "The host wrote a different number of bytes than were sent.");
    return answered;
  }

  /** Opens an environment's viewer on its host; called only after the viewer route's own IAM (remote-viewer). */
  async openViewer(hostId: string, args: { environmentId: string; epoch: number }): Promise<Duplex> {
    const expected = this.streams.expect(hostId);
    const result = this.call(hostId, "viewer.open", { ...args, streamId: expected.streamId });
    result.catch((error: unknown) => expected.cancel(error instanceof Error ? error.message : "The viewer could not open."));
    return computeStreamPipes.duplex(await expected.connected);
  }

  /**
   * Revocation in one step (design section 4, M1): the gateway trust of the host's environments is
   * revoked first, then the host and its credentials in the store, then every connection of the host
   * is closed at once. A reconnect is refused by the store's revoked state.
   */
  async revokeHost(hostId: string, reason: string): Promise<boolean> {
    await this.options.onHostRevoked?.(hostId);
    const revoked = await this.options.credentials.registry.revokeHost(hostId, this.options.credentials.now());
    const session = this.sessions.get(hostId);
    if (session !== undefined && session.open && session.mode === "full") {
      session.call("host.revoked", { reason }).catch(() => {
        /* best-effort: the courtesy notice races the close below, and security never depends on it */
      });
    }
    // Data connections first: closing the control connection ends its session, which would otherwise
    // close them as merely gone away rather than revoked.
    this.streams.closeHost(hostId, COMPUTE_CLOSE.revoked, "host-revoked");
    session?.close(COMPUTE_CLOSE.revoked, "host-revoked");
    this.log(hostId, "revoked", "The host was removed; its connections were closed.");
    return revoked;
  }

  /** Closes every connection (the listener is stopping). */
  close(): void {
    for (const [hostId, session] of this.sessions) {
      session.close(COMPUTE_CLOSE.goingAway, "server stopping");
      this.streams.closeHost(hostId, COMPUTE_CLOSE.goingAway, "server stopping");
    }
  }

  private async ended(session: ComputeControlSession): Promise<void> {
    if (this.sessions.get(session.hostId) !== session) return;
    this.sessions.delete(session.hostId);
    this.streams.closeHost(session.hostId, COMPUTE_CLOSE.goingAway, "control connection ended");
    await this.options.credentials.registry.updateHost(session.hostId, { connection: "reconnecting", lastSeenAtMs: this.options.credentials.now() });
    this.log(session.hostId, "disconnected", "The host's control connection ended.");
  }

  private refuse(socket: ComputeSocket, hostId: string | null, error: unknown): void {
    const code = error instanceof ComputeRefusal ? error.code : "invalid-request";
    const why = error instanceof ComputeRefusal ? code : `an internal failure: ${error instanceof Error ? error.message : String(error)}`;
    this.log(hostId, "refused", `A connection was refused (${why}).`);
    socket.close(COMPUTE_CLOSE.refused, code);
  }

  private log(hostId: string | null, kind: string, detail: string): void {
    this.options.log?.({ hostId, kind, detail });
  }
}
