// Where a Flow recording's trace is read. A recording (`./offline-input.ts`, frozen) names its
// operations, but the state engine replays the whole trace: what was sent, what came back and
// the artifacts it carried. Every recording this directory hands out -- the attempt's own from
// `currentRecording`, and every one `list` answers -- is tied here to a reader of its trace,
// carried beside it and never shown. A recording built anywhere else has none.

import type { ClientGatewayTraceStore } from "../../../../client-gateway/index.ts";
import {
  automationStudioGatewayTraceClosedCopy,
  AutomationStudioGatewayTraceRecordingInputs,
  type AutomationStudioGatewayTraceSource
} from "../../../../runtime/recording/gateway-trace/attempt-recording/index.ts";
import type { AutomationStudioFlowRecording } from "./offline-input.ts";

/** Reads the recording's trace closed: where it is when no option is given, else copied into `into` under `asTraceId`. */
type TraceReader = (options?: { asTraceId?: string; into?: ClientGatewayTraceStore }) => Promise<AutomationStudioGatewayTraceSource>;

const READERS = new WeakMap<AutomationStudioFlowRecording, TraceReader>();

export const AutomationStudioFlowRecordingTraces = Object.freeze({
  /** Ties `recording` to the reader of its trace and answers it, frozen. */
  attach(recording: AutomationStudioFlowRecording, read: TraceReader): AutomationStudioFlowRecording {
    const { inputs: rawInputs, ...rest } = recording;
    const inputs = AutomationStudioGatewayTraceRecordingInputs.nonSecret(rawInputs);
    const frozen = Object.freeze({
      ...rest,
      operations: Object.freeze([...recording.operations]),
      ...(inputs === undefined ? {} : { inputs })
    });
    READERS.set(frozen, read);
    return frozen;
  },
  /**
   * The recording's trace, closed, for the state engine (`runAutomationStudioOfflineStateTrial`'s
   * `source`); undefined for a recording this directory did not hand out.
   */
  async traceOf(recording: AutomationStudioFlowRecording, options?: { asTraceId?: string; into?: ClientGatewayTraceStore }): Promise<AutomationStudioGatewayTraceSource | undefined> {
    const read = READERS.get(recording);
    if (read === undefined) return undefined;
    const source = await read(options);
    if (recording.inputs === undefined) return source;
    const manifest = await source.store.readManifest(source.traceId);
    if (manifest === undefined || AutomationStudioGatewayTraceRecordingInputs.fromManifest(manifest) !== undefined) return source;
    const context = AutomationStudioGatewayTraceRecordingInputs.withContext(manifest.context, recording.inputs);
    if (context === manifest.context) return source;
    if (options?.into !== undefined) {
      await source.store.writeManifest({ ...manifest, context });
      return source;
    }
    const store = await automationStudioGatewayTraceClosedCopy({
      store: source.store,
      traceId: source.traceId,
      asTraceId: source.traceId,
      now: Date.now,
      recordingInputs: recording.inputs
    });
    return { store, traceId: source.traceId };
  }
});
