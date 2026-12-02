// Every exploration and repair attempt is recorded for its Flow (user, 2026-11-30: "ANY further
// exploration runs/repair runs should be added to the recordings for that flow, and used in the
// offline engine"), whether or not the deployment traces client gateway episodes
// (`FLUXIQ_CLIENT_GATEWAY_TRACE`, the Lab's switch). Only the person's settings turn it off, and
// the caller asks for a recording only while they are on.
//
// The recording is the same gateway trace the Lab's exploration arm records:
//
// - With the Lab's tracing on, the attempt already runs inside the build's traced exploration
//   episode, so that episode's trace is the recording and nothing else is opened.
// - Otherwise the attempt runs as its own traced episode here, into a memory store of its own
//   that lives only as long as the recording is held. Nothing is written anywhere until the
//   caller saves the recording with its Flow.
//
// The client gateway is handed `gatewaySource(lab)`: the Lab's episode when one is open in the
// dispatching context, else the attempt's here, so the two never record the same traffic twice.
// Payloads are screened exactly as the Lab's traces are (the episodes' screening sink). An
// attempt's own episode records no control events: the inputs that reach Core outside the socket
// are recorded only into the Lab's installed episodes.

import {
  CLIENT_GATEWAY_PROTOCOL_VERSION,
  CLIENT_GATEWAY_TRACE_CAPTURE_BOUNDARY_VERSION,
  CLIENT_GATEWAY_TRACE_SCHEMA_VERSION,
  CLIENT_GATEWAY_TRACE_TAP_STREAMS,
  ClientGatewayTraceMemoryStore,
  type ClientGatewayTraceCaptureSource,
  type ClientGatewayTraceSink
} from "../../../../client-gateway/index.ts";
import { AutomationStudioGatewayTraceEpisodes } from "../episodes.ts";
import { AutomationStudioGatewayTraceInstallation } from "../installation.ts";
import type { AutomationStudioGatewayTraceEpisodesOptions } from "../types.ts";
import { AUTOMATION_STUDIO_GATEWAY_TRACE_CONTEXT } from "../wiring/index.ts";
import { AutomationStudioGatewayTraceAttemptRecording } from "./recording.ts";

/** Buffered events are written to the attempt's memory store every 256 events, and every second while any wait. */
const ATTEMPT_FLUSH = Object.freeze({ everyEvents: 256, intervalMs: 1_000 });

/** Which attempt is being recorded: its project and Flow, the build id that names its episode, and the screened context its manifest keeps. */
export type AutomationStudioGatewayTraceAttemptTarget = {
  projectId: string;
  flowId: string;
  episodeId: string;
  context: unknown;
};

export type AutomationStudioGatewayTraceAttemptRecordingsOptions = Partial<Pick<AutomationStudioGatewayTraceEpisodesOptions, "now" | "newTraceId" | "reportFailure" | "flush">>;

export class AutomationStudioGatewayTraceAttemptRecordings {
  private readonly episodes: AutomationStudioGatewayTraceEpisodes;
  private readonly now: () => number;

  constructor(options: AutomationStudioGatewayTraceAttemptRecordingsOptions = {}) {
    this.now = options.now ?? Date.now;
    this.episodes = new AutomationStudioGatewayTraceEpisodes({
      enabled: true,
      // Each attempt's trace has a store of its own, dropped with the recording.
      storeFor: () => new ClientGatewayTraceMemoryStore(),
      now: this.now,
      flush: options.flush ?? ATTEMPT_FLUSH,
      contractVersions: {
        "client-gateway.protocol": CLIENT_GATEWAY_PROTOCOL_VERSION,
        "client-gateway.trace-schema": String(CLIENT_GATEWAY_TRACE_SCHEMA_VERSION),
        "client-gateway.trace-capture-boundary": String(CLIENT_GATEWAY_TRACE_CAPTURE_BOUNDARY_VERSION)
      },
      gatewayStreams: Object.values(CLIENT_GATEWAY_TRACE_TAP_STREAMS),
      ...(options.newTraceId ? { newTraceId: options.newTraceId } : {}),
      ...(options.reportFailure ? { reportFailure: options.reportFailure } : {})
    });
  }

  /**
   * What the client gateway records through: `lab`'s episode where one is open in the
   * dispatching context, else the attempt's recorded here, else nothing.
   */
  gatewaySource(lab: ClientGatewayTraceCaptureSource | undefined): ClientGatewayTraceCaptureSource {
    return Object.freeze({ current: (): ClientGatewayTraceSink | undefined => lab?.current() ?? this.episodes.current()?.sink });
  }

  /**
   * Runs `work` with the attempt recorded and hands it the recording; `undefined` only when its
   * trace could not open (reported, and the work goes on unrecorded). The attempt's own episode
   * closes with how the work ended.
   */
  async record<T>(target: AutomationStudioGatewayTraceAttemptTarget, work: (recording: AutomationStudioGatewayTraceAttemptRecording | undefined) => Promise<T>): Promise<T> {
    const lab = AutomationStudioGatewayTraceInstallation.current()?.current();
    if (lab !== undefined && lab.projectId === target.projectId && lab.activity === "exploration") return await work(new AutomationStudioGatewayTraceAttemptRecording(lab, this.now));
    const episode = { projectId: target.projectId, episodeId: target.episodeId, activity: "exploration" as const, flowId: target.flowId, context: { schema: AUTOMATION_STUDIO_GATEWAY_TRACE_CONTEXT.attemptRecording, value: target.context } };
    return await this.episodes.run(episode, async () => {
      const open = this.episodes.current();
      return await work(open === undefined ? undefined : new AutomationStudioGatewayTraceAttemptRecording(open, this.now));
    });
  }
}
