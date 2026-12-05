// One attempt's recording while it is being made: the traced episode whose trace holds what the
// client gateway sent and received for the attempt, read without disturbing it. The operations
// so far are read synchronously; the trace itself is read by `snapshot`, which flushes what is
// buffered and answers a closed copy (or the trace itself, once the episode has closed and no
// other id is asked for).

import type { ClientGatewayTraceOperation, ClientGatewayTraceStore } from "../../../../client-gateway/index.ts";
import type { AutomationStudioGatewayTraceOpenEpisode } from "../open-episode.ts";
import { automationStudioGatewayTraceClosedCopy } from "./closed-copy.ts";
import { AutomationStudioGatewayTraceRecordingInputs } from "./trace-inputs.ts";

/** Where a closed trace can be read: the store holding it and its id there. */
export type AutomationStudioGatewayTraceSource = { readonly store: ClientGatewayTraceStore; readonly traceId: string };

export class AutomationStudioGatewayTraceAttemptRecording {
  private readonly episode: AutomationStudioGatewayTraceOpenEpisode;
  private readonly now: () => number;

  constructor(episode: AutomationStudioGatewayTraceOpenEpisode, now: () => number) {
    this.episode = episode;
    this.now = now;
  }

  /** The project the recording's trace is kept for. */
  get projectId(): string {
    return this.episode.projectId;
  }

  /** The id of the trace being recorded. */
  get traceId(): string {
    return this.episode.traceId;
  }

  /** The action commands recorded so far, screened, in order. */
  operations(): readonly ClientGatewayTraceOperation[] {
    return this.episode.operations();
  }

  /**
   * The trace as it stands, closed: copied into `into` (a new memory store when none is given)
   * under `asTraceId` when either is given or the episode is still open, otherwise the closed
   * trace where it was written.
   */
  async snapshot(options: { asTraceId?: string; into?: ClientGatewayTraceStore; recordingInputs?: Readonly<Record<string, unknown>> } = {}): Promise<AutomationStudioGatewayTraceSource> {
    const closed = this.episode.sink.status().state === "closed";
    const recordingInputs = AutomationStudioGatewayTraceRecordingInputs.nonSecret(options.recordingInputs);
    if (closed && options.asTraceId === undefined && options.into === undefined && recordingInputs === undefined) return { store: this.episode.store, traceId: this.episode.traceId };
    if (!closed) await this.episode.sink.flush();
    const traceId = options.asTraceId ?? this.episode.traceId;
    const store = await automationStudioGatewayTraceClosedCopy({
      store: this.episode.store,
      traceId: this.episode.traceId,
      asTraceId: traceId,
      now: this.now,
      ...(options.into === undefined ? {} : { into: options.into }),
      ...(recordingInputs === undefined ? {} : { recordingInputs })
    });
    return { store, traceId };
  }
}
