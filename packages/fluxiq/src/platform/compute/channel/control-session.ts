import { randomBytes } from "node:crypto";
import { issueComputeHostCredential } from "../credentials/index.ts";
import { ComputeRefusal } from "../model/index.ts";
import { computeCallResults, computeCoreCallArgs, computeFrameCodec, parseComputeHostCallArgs, parseComputeHostEvent } from "../protocol/index.ts";
import type { ComputeCoreCallName, ComputeFrame, ComputeHostCallName, ComputeHostCalls, ComputeHostEvent } from "../protocol/index.ts";
import { COMPUTE_CLOSE } from "./close-codes.ts";
import type { ComputeChannelOptions } from "./types.ts";
import type { ComputeSocket } from "./websocket/index.ts";

type PendingCall = { call: ComputeHostCallName; resolve(result: unknown): void; reject(error: Error): void };

/** Missed pongs that end a connection (liveness, not a limit on work). */
const MISSED_PONGS_THAT_END = 2;

/**
 * One host's authenticated control connection. Core calls the host (only the allow-listed calls,
 * only `agent.update` in update-only mode); the host may call `enrolment.ticket` for its own
 * environments and `credential.renew`, and send events, which are read strictly and limited to its
 * own placements (B4). Core sends a fresh challenge at two thirds of the credential's life; the
 * connection closes if the credential expires unrenewed, or after two missed pongs.
 */
export class ComputeControlSession {
  private readonly pending = new Map<string, PendingCall>();
  private missedPongs = 0;
  private readonly pinger: NodeJS.Timeout;
  private renewTimer: NodeJS.Timeout | null = null;
  private expiryTimer: NodeJS.Timeout | null = null;

  constructor(
    readonly hostId: string,
    readonly mode: "full" | "update-only",
    private readonly socket: ComputeSocket,
    private readonly options: ComputeChannelOptions,
    credentialExpiresAtMs: number,
    private readonly onClosed: (session: ComputeControlSession) => void
  ) {
    socket.listen({
      text: (message) => void this.take(message),
      binary: () => this.violation("binary data on the control connection"),
      pong: () => {
        this.missedPongs = 0;
      },
      close: () => this.closed()
    });
    this.pinger = setInterval(() => this.ping(), options.pingEveryMs ?? 15_000);
    this.pinger.unref();
    this.scheduleCredential(credentialExpiresAtMs);
  }

  get open(): boolean {
    return this.socket.open;
  }

  async call<N extends ComputeHostCallName>(call: N, args: ComputeHostCalls[N]["args"], signal?: AbortSignal): Promise<ComputeHostCalls[N]["result"]> {
    if (this.mode === "update-only" && call !== "agent.update") throw new ComputeRefusal("protocol-mismatch", "This compute host runs another protocol version; it can only be updated.");
    const checked = parseComputeHostCallArgs(call, args);
    if (!this.socket.open) throw new ComputeRefusal("host-offline", "Your compute host is offline.");
    const id = randomBytes(12).toString("base64url");
    const answer = new Promise<unknown>((resolve, reject) => {
      this.pending.set(id, { call, resolve, reject });
      signal?.addEventListener("abort", () => {
        if (this.pending.delete(id)) reject(new ComputeRefusal("host-offline", "The call was stopped."));
      }, { once: true });
    });
    this.socket.sendText(computeFrameCodec.encode({ v: 1, kind: "call", id, call, args: checked }));
    return computeCallResults.host(call, await answer);
  }

  close(code: number, reason: string): void {
    this.socket.close(code, reason);
  }

  private async take(message: string): Promise<void> {
    let frame: ComputeFrame;
    try {
      frame = computeFrameCodec.decode(message);
    } catch (error) {
      this.violation(error instanceof Error ? error.message : "an unreadable frame");
      return;
    }
    if (frame.kind === "result") this.answered(frame);
    else if (frame.kind === "call") await this.serve(frame.id, frame.call, frame.args);
    else if (frame.kind === "event") await this.event(frame.event, frame.data);
    else this.violation(`a ${frame.kind} frame on an open control connection`);
  }

  private answered(frame: Extract<ComputeFrame, { kind: "result" }>): void {
    const pending = this.pending.get(frame.id);
    if (pending === undefined) {
      this.log("ignored", "An answer to no call Core made was ignored.");
      return;
    }
    this.pending.delete(frame.id);
    if (frame.ok) pending.resolve(frame.result);
    else pending.reject(new ComputeRefusal("not-allowed", `The compute host refused ${pending.call}: ${frame.error.message}`));
  }

  private async serve(id: string, call: string, args: unknown): Promise<void> {
    try {
      if (!computeCoreCallArgs.isName(call)) throw new ComputeRefusal("not-allowed", `"${call}" is not a call a host may make.`);
      const result = await this.run(call, args);
      this.send({ v: 1, kind: "result", id, ok: true, result });
    } catch (error) {
      const refusal = error instanceof ComputeRefusal ? error : new ComputeRefusal("not-allowed", "The call failed.");
      this.log("refused", `${call} was refused (${refusal.code}).`);
      this.send({ v: 1, kind: "result", id, ok: false, error: { code: refusal.code, message: refusal.message } });
      if (refusal.code === "host-suspect" || refusal.code === "host-revoked") this.close(COMPUTE_CLOSE.refused, refusal.code);
    }
  }

  private async run(call: ComputeCoreCallName, raw: unknown): Promise<unknown> {
    if (call === "credential.renew") {
      const args = computeCoreCallArgs.parse(call, raw);
      const issued = await issueComputeHostCredential(this.options.credentials, { hostId: this.hostId, ...args });
      this.scheduleCredential(issued.expiresAtMs);
      return issued;
    }
    if (this.mode !== "full") throw new ComputeRefusal("protocol-mismatch", "Only an update is allowed on another protocol version.");
    const args = computeCoreCallArgs.parse(call, raw);
    if (!await this.options.placements.ownsEnvironment(this.hostId, args.environmentId, args.epoch)) {
      throw new ComputeRefusal("not-allowed", "That environment is not placed on this host.");
    }
    return { ticket: await this.options.enrolmentTicket(this.hostId, args.environmentId, args.epoch) };
  }

  private async event(name: string, data: unknown): Promise<void> {
    if (this.mode !== "full") return;
    let event: ComputeHostEvent;
    try {
      event = parseComputeHostEvent(name, data);
    } catch (error) {
      this.violation(error instanceof Error ? error.message : "an unreadable event");
      return;
    }
    if (event.event === "inventory") {
      const own = [];
      for (const report of event.data.environments) {
        if (await this.options.placements.ownsEnvironment(this.hostId, report.environmentId)) own.push(report);
        else this.log("ignored", `The host reported environment ${report.environmentId}, which is not placed on it; ignored.`);
      }
      event = { event: "inventory", data: { full: event.data.full, environments: own } };
    }
    this.options.onEvent?.(this.hostId, event);
  }

  private scheduleCredential(expiresAtMs: number): void {
    if (this.renewTimer !== null) clearTimeout(this.renewTimer);
    if (this.expiryTimer !== null) clearTimeout(this.expiryTimer);
    const left = Math.max(0, expiresAtMs - this.options.credentials.now());
    this.renewTimer = setTimeout(() => this.challenge(), Math.floor((left * 2) / 3));
    this.expiryTimer = setTimeout(() => this.close(COMPUTE_CLOSE.refused, "credential-invalid"), left);
    this.renewTimer.unref();
    this.expiryTimer.unref();
  }

  private challenge(): void {
    const { nonce } = this.options.credentials.challenges.issue();
    this.send({ v: 1, kind: "challenge", nonce, installId: this.options.credentials.installId, origin: this.options.credentials.origin });
  }

  private ping(): void {
    if (this.missedPongs >= MISSED_PONGS_THAT_END) {
      this.close(COMPUTE_CLOSE.liveness, "no answer to pings");
      return;
    }
    this.missedPongs += 1;
    this.socket.ping();
  }

  private send(frame: ComputeFrame): void {
    if (this.socket.open) this.socket.sendText(computeFrameCodec.encode(frame));
  }

  private violation(detail: string): void {
    this.log("violation", `Closed for a protocol violation: ${detail}.`);
    this.close(COMPUTE_CLOSE.violation, "protocol violation");
  }

  private closed(): void {
    clearInterval(this.pinger);
    if (this.renewTimer !== null) clearTimeout(this.renewTimer);
    if (this.expiryTimer !== null) clearTimeout(this.expiryTimer);
    for (const pending of this.pending.values()) pending.reject(new ComputeRefusal("host-offline", "Your compute host is offline."));
    this.pending.clear();
    this.onClosed(this);
  }

  private log(kind: string, detail: string): void {
    this.options.log?.({ hostId: this.hostId, kind, detail });
  }
}
