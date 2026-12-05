import type { ClientGatewayServerMessage } from "@fluxiq/contracts/client-gateway";
import { EnvironmentClientError } from "../error.ts";
import type { EnvironmentRecordingSender } from "./sender.ts";
import type { EnvironmentRecording } from "./recording.ts";

type Waiting = { recording: EnvironmentRecording; resolve(recording: EnvironmentRecording): void; reject(error: Error): void };

/**
 * The recording this client is in, as Core has said it is. A recording is going only once Core said it started
 * (`server.start_recording`), whoever asked: this client (`start`) or Core itself, from the panel. It ends when Core
 * says it stopped (`server.stop_recording`), which Core sends once it has finished the recording, again whoever asked.
 * A person's acts are recorded only while one is going.
 *
 * A start or stop this client asked for waits for Core's word and nothing else: no clock ends it. When Core refuses,
 * its refusal (`server.error` naming the recording) rejects it in Core's words. When the connection comes back while
 * one waits, it is sent again on the new session: Core answers a start or stop it already carried out the same way
 * again, so nothing is done twice. Stopping the client rejects what still waits; the recording itself stays open in
 * Core until it is stopped.
 */
export class EnvironmentRecordingState {
  private going: EnvironmentRecording | undefined;
  private starting: Waiting | undefined;
  private finishing: Waiting | undefined;
  private made = 0;

  constructor(private readonly sender: EnvironmentRecordingSender, private readonly heard: (recording: EnvironmentRecording | undefined) => void, private readonly domainId: string) {}

  /** The recording going now, if any. */
  active(): EnvironmentRecording | undefined {
    return this.going === undefined ? undefined : { ...this.going };
  }

  /** Asks Core to start a recording described by `description`, and answers it once Core has started it. */
  async start(description: string): Promise<EnvironmentRecording> {
    const said = typeof description === "string" ? description.trim() : "";
    // Only an empty one is refused here; Core checks the rest of what it keeps, and its refusal rejects the start in its words.
    if (said.length === 0) {
      throw new EnvironmentClientError("environment_client.recording_description_required", "Say what the recording will show before starting it.");
    }
    this.refuseWhileBusy();
    this.made += 1;
    const recording: EnvironmentRecording = { recordingId: `recording.${Date.now().toString(36)}.${this.made}.${Math.random().toString(36).slice(2, 10)}`, description: said };
    const started = this.wait(recording, (waiting) => { this.starting = waiting; });
    await this.sendStart(recording);
    return await started;
  }

  /** Asks Core to stop the recording going now, and answers it once Core has finished it, ready to be named as a run's evidence. */
  async stop(): Promise<EnvironmentRecording> {
    if (this.starting !== undefined) throw new EnvironmentClientError("environment_client.recording_busy", "The recording is still starting: wait for startRecording to answer, then stop it.");
    if (this.finishing !== undefined) throw new EnvironmentClientError("environment_client.recording_busy", `Recording ${this.finishing.recording.recordingId} is already being stopped.`);
    const recording = this.going;
    if (recording === undefined) throw new EnvironmentClientError("environment_client.not_recording", "No recording is going, so there is none to stop.");
    // From now on a person's acts are not recorded: the recording is finishing.
    this.going = undefined;
    const finished = this.wait(recording, (waiting) => { this.finishing = waiting; });
    await this.sendStop(recording);
    return await finished;
  }

  /** Takes in what Core said about recordings; any other message is not this state's. */
  hear(message: ClientGatewayServerMessage): void {
    if (message.type === "server.start_recording") this.startedByCore(message.payload.recordingId);
    else if (message.type === "server.stop_recording") this.stoppedByCore(message.payload.recordingId);
    else if (message.type === "server.error") this.refusedByCore(message.payload);
  }

  /** A new session is ready: a start or stop still waiting for Core's word is asked again on it. */
  async sessionReady(): Promise<void> {
    if (this.starting !== undefined) await this.sendStart(this.starting.recording);
    if (this.finishing !== undefined) await this.sendStop(this.finishing.recording);
  }

  /** The client stopped: what still waits for Core's word will not hear it. */
  clientStopped(): void {
    const why = "The client stopped before Core answered.";
    this.starting?.reject(new EnvironmentClientError("environment_client.stopped", `${why} Whether recording ${this.starting.recording.recordingId} started is not known here.`));
    this.finishing?.reject(new EnvironmentClientError("environment_client.stopped", `${why} Recording ${this.finishing.recording.recordingId} may still be open in Core: stop it again once the client is back.`));
    if (this.finishing !== undefined) this.going = this.finishing.recording;
    this.starting = undefined;
    this.finishing = undefined;
  }

  private refuseWhileBusy(): void {
    if (this.going !== undefined) throw new EnvironmentClientError("environment_client.recording_busy", `Recording ${this.going.recordingId} is going: stop it before starting another.`);
    if (this.starting !== undefined) throw new EnvironmentClientError("environment_client.recording_busy", "A recording is already starting.");
    if (this.finishing !== undefined) throw new EnvironmentClientError("environment_client.recording_busy", `Recording ${this.finishing.recording.recordingId} is still being stopped: wait for stopRecording to answer.`);
  }

  private wait(recording: EnvironmentRecording, hold: (waiting: Waiting) => void): Promise<EnvironmentRecording> {
    return new Promise<EnvironmentRecording>((resolve, reject) => hold({ recording, resolve, reject }));
  }

  private async sendStart(recording: EnvironmentRecording): Promise<void> {
    try {
      await this.sender.start({ recordingId: recording.recordingId, description: recording.description ?? "", domainId: this.domainId });
    } catch (error) {
      if (this.starting?.recording.recordingId !== recording.recordingId) return;
      this.starting.reject(error instanceof Error ? error : new Error(String(error)));
      this.starting = undefined;
    }
  }

  private async sendStop(recording: EnvironmentRecording): Promise<void> {
    try {
      await this.sender.stop({ recordingId: recording.recordingId });
    } catch (error) {
      if (this.finishing?.recording.recordingId !== recording.recordingId) return;
      this.finishing.reject(error instanceof Error ? error : new Error(String(error)));
      this.finishing = undefined;
      // It was not stopped: it is still going.
      this.going = recording;
    }
  }

  private startedByCore(recordingId: string): void {
    const asked = this.starting?.recording.recordingId === recordingId ? this.starting : undefined;
    if (asked === undefined && this.going?.recordingId === recordingId) return;
    this.going = asked?.recording ?? { recordingId };
    if (asked !== undefined) {
      this.starting = undefined;
      asked.resolve({ ...asked.recording });
    }
    this.heard(this.active());
  }

  private stoppedByCore(recordingId: string | undefined): void {
    const asked = this.finishing !== undefined && (recordingId === undefined || recordingId === this.finishing.recording.recordingId) ? this.finishing : undefined;
    if (asked !== undefined) {
      this.finishing = undefined;
      asked.resolve({ ...asked.recording });
      this.heard(undefined);
      return;
    }
    // Core stopped the recording going (from the panel); a stop naming another recording is not about this one.
    if (this.going === undefined || (recordingId !== undefined && recordingId !== this.going.recordingId)) return;
    this.going = undefined;
    this.heard(undefined);
  }

  private refusedByCore(error: { message: string; code?: string; metadata?: Record<string, unknown> }): void {
    const named = typeof error.metadata?.recordingId === "string" ? error.metadata.recordingId : undefined;
    if (named === undefined) return;
    const refusal = new EnvironmentClientError("environment_client.recording_refused", `Core refused it${error.code ? ` (${error.code})` : ""}: ${error.message}`);
    if (this.starting?.recording.recordingId === named) {
      this.starting.reject(refusal);
      this.starting = undefined;
    } else if (this.finishing?.recording.recordingId === named) {
      this.finishing.reject(refusal);
      // Core did not finish it: it is still going.
      this.going = this.finishing.recording;
      this.finishing = undefined;
    }
  }
}
