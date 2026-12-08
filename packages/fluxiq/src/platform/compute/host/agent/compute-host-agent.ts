import { setTimeout as wait } from "node:timers/promises";
import { computeCloseRefusal } from "../../channel/index.ts";
import type { ComputeSocket } from "../../channel/index.ts";
import { computeSecretDigest } from "../../credentials/index.ts";
import { ComputeRefusal } from "../../model/index.ts";
import type { ComputeRefusalCode } from "../../model/index.ts";
import { COMPUTE_CHANNEL_PATH, COMPUTE_PROTOCOL_VERSION, computeCallResults, computeFrameCodec, computeFrameFields as f } from "../../protocol/index.ts";
import type { ComputeFrame } from "../../protocol/index.ts";
import { ComputeAgentConnection, type ComputeAgentCredential } from "./agent-connection.ts";
import { computeReconnectDelay } from "./reconnect-delay.ts";
import type { ComputeAgentEnding, ComputeHostAgentOptions } from "./types.ts";

type SessionOutcome = { welcomed: boolean; refusal: ComputeRefusalCode | null; revoked: boolean };

/**
 * The compute host agent's main loop: it holds one outbound control connection to its origin and
 * reconnects forever with full-jitter backoff (1 s to 60 s), leaving every environment container
 * running while it is away. It stops only when Core removed the host (it then cleans up and deletes
 * its key) or marked it suspect (it must join again), or when asked to.
 */
export class ComputeHostAgent {
  private credential: ComputeAgentCredential | null = null;

  constructor(private readonly options: ComputeHostAgentOptions) {}

  async run(signal: AbortSignal): Promise<ComputeAgentEnding> {
    let attempt = 0;
    while (!signal.aborted) {
      let outcome: SessionOutcome;
      try {
        outcome = await this.session(signal);
      } catch (error) {
        const code = error instanceof ComputeRefusal ? error.code : null;
        outcome = { welcomed: false, refusal: code, revoked: false };
        this.log(`Could not reach Core: ${error instanceof Error ? error.message : String(error)}`);
      }
      if (outcome.revoked || outcome.refusal === "host-revoked") return this.removed();
      if (outcome.refusal === "host-suspect") {
        this.log("Core marked this host suspect (its key was used from two places). Join it again with a new token.");
        return "suspect";
      }
      if (outcome.refusal === "credential-invalid" || outcome.refusal === "proof-invalid") this.credential = null;
      attempt = outcome.welcomed ? 0 : attempt + 1;
      const delay = computeReconnectDelay(attempt, this.options.random);
      await (this.options.sleep ?? sleepUnlessStopped)(delay, signal);
    }
    return "stopped";
  }

  private async session(signal: AbortSignal): Promise<SessionOutcome> {
    const credential = await this.currentCredential();
    const socket = await this.options.dial(COMPUTE_CHANNEL_PATH, { Authorization: `FluxIQ-Host ${credential.credential}` });
    const onStop = (): void => socket.close(1001, "agent stopping");
    signal.addEventListener("abort", onStop, { once: true });
    try {
      const mode = await this.handshake(socket, credential);
      if (typeof mode !== "string") return mode;
      this.log(mode === "full" ? "Connected to Core." : "Connected to Core on another protocol version; waiting for an update.");
      return await new Promise<SessionOutcome>((resolve) => {
        const connection: ComputeAgentConnection = new ComputeAgentConnection(socket, mode, this.options, credential, (renewed) => {
          this.credential = renewed;
        }, (code, reason) => resolve({ welcomed: true, refusal: computeCloseRefusal(code, reason), revoked: connection.revoked }));
        connection.report().catch((error: unknown) => {
          this.log(`Reporting this host's environments failed: ${error instanceof Error ? error.message : String(error)}`);
        });
      });
    } finally {
      signal.removeEventListener("abort", onStop);
    }
  }

  /** Answers the connection's challenge with `hello`; the welcome's mode, or why it closed. */
  private handshake(socket: ComputeSocket, credential: ComputeAgentCredential): Promise<"full" | "update-only" | SessionOutcome> {
    const { state, key } = this.options;
    return new Promise((resolve) => {
      let challenged = false;
      socket.listen({
        text: (message) => {
          let frame: ComputeFrame;
          try {
            frame = computeFrameCodec.decode(message);
          } catch {
            // An unreadable frame before the welcome means this is not a Core worth trusting.
            socket.close(1008, "protocol violation");
            return;
          }
          if (!challenged && frame.kind === "challenge") {
            challenged = true;
            if (frame.installId !== state.installId || frame.origin !== state.origin) {
              this.log("The server's challenge named another install or origin; refused.");
              socket.close(1008, "challenge for another install");
              return;
            }
            this.options.facts().then((facts) => {
              const signature = key.sign("fluxiq.compute.channel.v1", [state.installId, state.origin, state.hostId, computeSecretDigest(credential.credential), frame.nonce]);
              socket.sendText(computeFrameCodec.encode({ v: 1, kind: "hello", protocol: this.options.protocol ?? COMPUTE_PROTOCOL_VERSION, hostId: state.hostId, facts, counter: state.counter, signature }));
            }, (error: unknown) => {
              this.log(`Reading this host's facts failed: ${error instanceof Error ? error.message : String(error)}`);
              socket.close(1011, "facts unavailable");
            });
            return;
          }
          if (challenged && frame.kind === "welcome") {
            resolve(frame.mode);
            return;
          }
          socket.close(1008, "protocol violation");
        },
        close: (code, reason) => resolve({ welcomed: false, refusal: computeCloseRefusal(code, reason), revoked: false })
      });
    });
  }

  private async currentCredential(): Promise<ComputeAgentCredential> {
    const now = (this.options.now ?? Date.now)();
    if (this.credential !== null && this.credential.expiresAtMs > now) return this.credential;
    const { state, key, http } = this.options;
    const challenge = await http.get("/api/platform/v1/compute/challenge");
    const issuedChallenge = f.record(answer(challenge), ["nonce", "expiresAtMs", "installId"], "challenge");
    if (f.token(issuedChallenge, "installId", "challenge") !== state.installId) throw new ComputeRefusal("proof-invalid", "The server named another install; this host refuses it.");
    const nonce = f.token(issuedChallenge, "nonce", "challenge");
    const signature = key.sign("fluxiq.compute.credential.v1", [state.installId, state.origin, state.hostId, nonce, state.counter]);
    const issued = computeCallResults.core("credential.renew", answer(await http.post(`/api/platform/v1/compute/hosts/${state.hostId}/credential`, { nonce, counter: state.counter, signature })));
    state.counter = issued.counter;
    await this.options.saveCounter(issued.counter);
    this.credential = { credential: issued.credential, expiresAtMs: issued.expiresAtMs };
    return this.credential;
  }

  private async removed(): Promise<ComputeAgentEnding> {
    this.log("This compute host was removed from Core. Removing its environments and its key.");
    await this.options.executor.call("host.revoked", { reason: "removed" }).catch((error: unknown) => {
      this.log(`Removing this host's environments failed: ${error instanceof Error ? error.message : String(error)}`);
    });
    await this.options.forgetKey();
    return "revoked";
  }

  private log(line: string): void {
    this.options.log?.(line);
  }
}

/** A refusal from the compute API, read from its JSON body; otherwise the body. */
function answer(response: { status: number; body: unknown }): unknown {
  if (response.status >= 200 && response.status < 300) return response.body;
  const body = response.body as { code?: unknown; error?: unknown } | null;
  const code = typeof body?.code === "string" ? body.code as ComputeRefusalCode : "invalid-request";
  throw new ComputeRefusal(code, typeof body?.error === "string" ? body.error : `The server answered ${response.status}.`);
}

async function sleepUnlessStopped(ms: number, signal: AbortSignal): Promise<void> {
  try {
    await wait(ms, undefined, { signal });
  } catch (error) {
    if ((error as { name?: string }).name !== "AbortError") throw error;
  }
}
