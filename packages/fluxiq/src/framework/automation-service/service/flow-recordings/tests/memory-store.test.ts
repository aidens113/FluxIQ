// A Flow's recordings for a service with no project storage keep the project store's rules
// (t1114 B10a): saved after an exploring attempt with its trace whole, saving twice keeps one,
// replacing removes the old one and notes why.
import { describe, expect, it } from "vitest";
import { admitClientGatewayTraceForMatching, CLIENT_GATEWAY_PROTOCOL_VERSION, CLIENT_GATEWAY_TRACE_CAPTURE_BOUNDARY_VERSION, CLIENT_GATEWAY_TRACE_SCHEMA_VERSION } from "../../../../../client-gateway/index.ts";
import { AutomationStudioGatewayTraceAttemptRecordings } from "../../../../../runtime/recording/gateway-trace/attempt-recording/index.ts";
import { scriptedGatewayRun } from "../../../../../runtime/recording/gateway-trace/attempt-recording/tests/scripted-gateway.ts";
import { automationStudioFlowRecordingAttempt, automationStudioFlowRecordingsOf, AutomationStudioFlowRecordingTraces, AutomationStudioMemoryFlowRecordings } from "../index.ts";

const CONTRACTS = {
  "client-gateway.protocol": CLIENT_GATEWAY_PROTOCOL_VERSION,
  "client-gateway.trace-schema": String(CLIENT_GATEWAY_TRACE_SCHEMA_VERSION),
  "client-gateway.trace-capture-boundary": String(CLIENT_GATEWAY_TRACE_CAPTURE_BOUNDARY_VERSION)
};

describe("AutomationStudioMemoryFlowRecordings", () => {
  it("serves a service with no pool, and keeps, dedupes and replaces as the project store does", async () => {
    const owner = {};
    const store = automationStudioFlowRecordingsOf(owner);
    expect(store).toBeInstanceOf(AutomationStudioMemoryFlowRecordings);
    let clock = 100;
    for (const attemptId of ["attempt.1", "attempt.2"]) {
      const recordings = new AutomationStudioGatewayTraceAttemptRecordings();
      await automationStudioFlowRecordingAttempt({ owner, projectId: "project.m", flowId: "flow.m", buildId: `build.${attemptId}`, place: "start", traceStateDomain: undefined, recordings, now: () => ++clock }, async () => {
        await scriptedGatewayRun({ steps: 2, trace: recordings.gatewaySource(undefined) });
        return { attempt: { attemptId, path: "explore" as const, status: "achieved" as const } };
      });
    }
    const [first, second] = await store.list("project.m", "flow.m");
    expect([first?.attemptId, second?.attemptId]).toEqual(["attempt.1", "attempt.2"]);
    expect(first?.operations).toHaveLength(2);
    const source = await AutomationStudioFlowRecordingTraces.traceOf(first!);
    expect((await admitClientGatewayTraceForMatching({ store: source!.store, traceId: source!.traceId, contractVersions: CONTRACTS })).refusal).toBeNull();
    await store.save("project.m", "flow.m", first!);
    expect(await store.list("project.m", "flow.m")).toHaveLength(2);
    await store.mark("project.m", "flow.m", first!.recordingId, "cut");
    expect((await store.ofAttempt("project.m", "flow.m", "attempt.1"))?.way).toBe("whole");
    await store.replace("project.m", "flow.m", first!.recordingId, second!.recordingId, "older run");
    expect((await store.list("project.m", "flow.m")).map((recording) => recording.recordingId)).toEqual([second!.recordingId]);
    expect(await store.notes("project.m", "flow.m")).toEqual([{ recordingId: first!.recordingId, replacedBy: second!.recordingId, reason: "older run", at: expect.any(Number) }]);
    await expect(store.replace("project.m", "flow.m", "recording.never", second!.recordingId, "gone")).rejects.toThrow(/not one of this Flow's recordings/u);
  });
});
