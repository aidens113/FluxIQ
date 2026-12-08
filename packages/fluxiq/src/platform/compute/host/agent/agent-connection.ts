import { randomBytes } from "node:crypto";
import { computeStreamPipes } from "../../channel/index.ts";
import type { ComputeSocket } from "../../channel/index.ts";
import { ComputeRefusal } from "../../model/index.ts";
import { computeCallResults, computeFrameCodec, isComputeHostCallName, parseComputeHostCallArgs } from "../../protocol/index.ts";
import type { ComputeCoreCallName, ComputeCoreCalls, ComputeFrame, ComputeHostCallName } from "../../protocol/index.ts";
import { openComputeDataStream } from "./open-data-stream.ts";
import type { ComputeHostAgentOptions } from "./types.ts";

type Pending = { call: ComputeCoreCallName; resolve(result: unknown): void; reject(error: Error): void };

/** The agent's live credential, held in memory only. */
export type ComputeAgentCredential = { credential: string; expiresAtMs: number };

/**
 * One welcomed control connection on the host's side. It answers only the allow-listed calls
 * (only `agent.update` in update-only mode), each read strictly before anything runs, fetches a
 * runner's enrolment ticket just before a start, renews the credential when Core sends a fresh
 * challenge, and opens a data connection for each stream Core names.
 */
export class ComputeAgentConnection {
  private readonly pending = new Map<string, Pending>();
  /** Set by `host.revoked`, so the loop ends instead of reconnecting. */
  revoked = false;
  draining = false;

  constructor(
    private readonly socket: ComputeSocket,
    private readonly mode: "full" | "update-only",
    private readonly options: ComputeHostAgentOptions,
    private credential: ComputeAgentCredential,
    private readonly onCredential: (credential: ComputeAgentCredential) => void,
    onClose: (code: number, reason: string) => void
  ) {
    socket.listen({
      text: (message) => void this.take(message),
      close: (code, reason) => {
        for (const pending of this.pending.values()) pending.reject(new ComputeRefusal("host-offline", "The control connection closed."));
        this.pending.clear();
        onClose(code, reason);
      }
    });
  }

  /** Sends the host's opening reports: the full inventory and its capacity. */
  async report(): Promise<void> {
    if (this.mode !== "full") return;
    const { environments } = await this.options.executor.call("host.inventory", {});
    this.send({ v: 1, kind: "event", event: "inventory", data: { full: true, environments } });
    this.send({ v: 1, kind: "event", event: "capacity", data: await this.options.executor.call("host.capacity", {}) });
  }

  private async take(message: string): Promise<void> {
    let frame: ComputeFrame;
    try {
      frame = computeFrameCodec.decode(message);
    } catch {
      // A frame the agent cannot read is never acted on; the connection is the thing that is wrong.
      this.socket.close(1008, "protocol violation");
      return;
    }
    if (frame.kind === "call") await this.serve(frame.id, frame.call, frame.args);
    else if (frame.kind === "result") this.answered(frame);
    else if (frame.kind === "challenge") await this.renew(frame).catch((error: unknown) => this.renewalFailed(error));
    else this.socket.close(1008, "protocol violation");
  }

  /**
   * A refused renewal leaves the current credential to expire, and Core then closes the connection;
   * the agent's loop asks for a credential over HTTPS, where the refusal (suspect, revoked) ends it.
   */
  private renewalFailed(error: unknown): void {
    this.options.log?.(`Renewing this host's credential failed: ${error instanceof Error ? error.message : String(error)}`);
  }

  private async serve(id: string, call: string, raw: unknown): Promise<void> {
    try {
      if (!isComputeHostCallName(call)) throw new ComputeRefusal("not-allowed", `"${call}" is not a call this host accepts.`);
      if (this.mode === "update-only" && call !== "agent.update") throw new ComputeRefusal("protocol-mismatch", "Only an update is allowed on another protocol version.");
      const result = await this.run(call, raw);
      this.send({ v: 1, kind: "result", id, ok: true, result });
    } catch (error) {
      const code = error instanceof ComputeRefusal ? error.code : "failed";
      const text = error instanceof Error ? error.message : String(error);
      this.options.log?.(`Refused ${call}: ${text}`);
      this.send({ v: 1, kind: "result", id, ok: false, error: { code, message: text } });
    }
  }

  private async run(call: ComputeHostCallName, raw: unknown): Promise<unknown> {
    const { executor } = this.options;
    switch (call) {
      case "host.configure": return executor.call(call, parseComputeHostCallArgs(call, raw));
      case "environment.allocate": return executor.call(call, parseComputeHostCallArgs(call, raw));
      case "environment.stop": return executor.call(call, parseComputeHostCallArgs(call, raw));
      case "environment.release": return executor.call(call, parseComputeHostCallArgs(call, raw));
      case "environment.inspect": return executor.call(call, parseComputeHostCallArgs(call, raw));
      case "agent.update": return executor.call(call, parseComputeHostCallArgs(call, raw));
      case "environment.start": {
        const args = parseComputeHostCallArgs(call, raw);
        const { ticket } = await this.callCore("enrolment.ticket", args);
        return executor.call(call, { ...args, ticket });
      }
      case "profile.export": {
        const args = parseComputeHostCallArgs(call, raw);
        const socket = await this.dataStream(args.streamId);
        return computeStreamPipes.send(socket, executor.exportProfile({ environmentId: args.environmentId, epoch: args.epoch, maxBytes: args.maxBytes }), args);
      }
      case "profile.import": {
        const args = parseComputeHostCallArgs(call, raw);
        const socket = await this.dataStream(args.streamId);
        return executor.importProfile({ environmentId: args.environmentId, epoch: args.epoch, maxBytes: args.maxBytes }, computeStreamPipes.receive(socket, args));
      }
      case "viewer.open": {
        const args = parseComputeHostCallArgs(call, raw);
        const socket = await this.dataStream(args.streamId);
        const remote = computeStreamPipes.duplex(socket);
        const viewer = executor.openViewer({ environmentId: args.environmentId, epoch: args.epoch });
        remote.pipe(viewer).pipe(remote);
        viewer.on("error", () => remote.destroy());
        remote.on("error", () => viewer.destroy());
        return { ok: true };
      }
      case "host.drain":
        this.draining = parseComputeHostCallArgs(call, raw).draining;
        return { ok: true };
      case "host.revoked":
        parseComputeHostCallArgs(call, raw);
        this.revoked = true;
        return { ok: true };
    }
  }

  private dataStream(streamId: string): Promise<ComputeSocket> {
    return openComputeDataStream(this.options, this.credential.credential, streamId);
  }

  private async renew(challenge: Extract<ComputeFrame, { kind: "challenge" }>): Promise<void> {
    const { state, key } = this.options;
    if (challenge.installId !== state.installId || challenge.origin !== state.origin) {
      this.socket.close(1008, "challenge for another install");
      return;
    }
    const signature = key.sign("fluxiq.compute.credential.v1", [state.installId, state.origin, state.hostId, challenge.nonce, state.counter]);
    const issued = await this.callCore("credential.renew", { nonce: challenge.nonce, counter: state.counter, signature });
    state.counter = issued.counter;
    await this.options.saveCounter(issued.counter);
    this.credential = { credential: issued.credential, expiresAtMs: issued.expiresAtMs };
    this.onCredential(this.credential);
  }

  private callCore<N extends ComputeCoreCallName>(call: N, args: ComputeCoreCalls[N]["args"]): Promise<ComputeCoreCalls[N]["result"]> {
    const id = randomBytes(12).toString("base64url");
    const answer = new Promise<unknown>((resolve, reject) => {
      this.pending.set(id, { call, resolve, reject });
    });
    this.send({ v: 1, kind: "call", id, call, args });
    return answer.then((result) => computeCallResults.core(call, result));
  }

  private answered(frame: Extract<ComputeFrame, { kind: "result" }>): void {
    const pending = this.pending.get(frame.id);
    if (pending === undefined) return;
    this.pending.delete(frame.id);
    if (frame.ok) pending.resolve(frame.result);
    else pending.reject(new ComputeRefusal("not-allowed", frame.error.message));
  }

  private send(frame: ComputeFrame): void {
    if (this.socket.open) this.socket.sendText(computeFrameCodec.encode(frame));
  }
}
