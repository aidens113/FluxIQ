// An attempt's recording (t1114 B10a): with the Lab's tracing off, an attempt records into an
// episode of its own; with it on, into the build's traced episode and nothing else. Either way the
// operations are screened as stored and the trace reads back closed and admitted for matching,
// mid-attempt and after it.
import { afterEach, describe, expect, it } from "vitest";
import { admitClientGatewayTraceForMatching, CLIENT_GATEWAY_PROTOCOL_VERSION, CLIENT_GATEWAY_TRACE_CAPTURE_BOUNDARY_VERSION, CLIENT_GATEWAY_TRACE_SCHEMA_VERSION, type ClientGatewayTraceStore } from "../../../../../client-gateway/index.ts";
import { createAutomationStudioGatewayTraceHost } from "../../wiring/index.ts";
import { AutomationStudioGatewayTraceAttemptRecordings, type AutomationStudioGatewayTraceAttemptRecording } from "../index.ts";
import { SCRIPTED_ACTION, scriptedGatewayRun } from "./scripted-gateway.ts";

const PROJECT = "project.attempt-recording";
const CONTRACTS = {
  "client-gateway.protocol": CLIENT_GATEWAY_PROTOCOL_VERSION,
  "client-gateway.trace-schema": String(CLIENT_GATEWAY_TRACE_SCHEMA_VERSION),
  "client-gateway.trace-capture-boundary": String(CLIENT_GATEWAY_TRACE_CAPTURE_BOUNDARY_VERSION)
};
const CARD = "4111111111111111";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function target(episodeId = "build.attempt-1") {
  return { projectId: PROJECT, flowId: "flow.1", episodeId, context: { flowId: "flow.1", place: "start" } };
}

async function admitted(source: { store: ClientGatewayTraceStore; traceId: string }) {
  return await admitClientGatewayTraceForMatching({ store: source.store, traceId: source.traceId, contractVersions: CONTRACTS });
}

describe("an attempt recorded with the Lab's tracing off", () => {
  it("records every command into its own episode, screened, and reads back admitted while open and once closed", async () => {
    let traces = 0;
    const recordings = new AutomationStudioGatewayTraceAttemptRecordings({ newTraceId: () => `trace.own-${++traces}` });
    const source = recordings.gatewaySource(undefined);
    let midway: Awaited<ReturnType<typeof admitted>> | undefined;
    let held: AutomationStudioGatewayTraceAttemptRecording | undefined;
    const run = await recordings.record(target(), async (recording) => {
      held = recording;
      const ran = await scriptedGatewayRun({ steps: 3, trace: source, extra: (index) => (index === 1 ? { note: `pay with ${CARD}` } : {}) });
      expect(recording?.operations()).toHaveLength(3);
      midway = await admitted(await recording!.snapshot());
      return ran;
    });
    expect(run.status).toBe("succeeded");
    expect(held?.traceId).toBe("trace.own-1");
    // Open, the snapshot is a closed copy: admitted, with every command it had taken.
    expect(midway?.refusal).toBeNull();
    expect(midway?.operations).toHaveLength(3);
    // The operations are the screened ones: the card number never reaches them.
    const operations = held!.operations();
    expect(operations.map((operation) => operation.actionType)).toEqual([SCRIPTED_ACTION, SCRIPTED_ACTION, SCRIPTED_ACTION]);
    expect(JSON.stringify(operations)).not.toContain(CARD);
    expect(JSON.stringify(operations[1]?.compared.parameters)).toContain("[withheld: secret]");
    // Closed, the trace itself is answered, and a copy under another id is admitted too.
    const closed = await held!.snapshot();
    expect(closed.traceId).toBe("trace.own-1");
    expect((await closed.store.readManifest("trace.own-1"))?.terminationReason).toBe("completed");
    const renamed = await held!.snapshot({ asTraceId: "recording.copy" });
    expect(renamed.traceId).toBe("recording.copy");
    const copy = await admitted(renamed);
    expect(copy.refusal).toBeNull();
    expect(copy.operations).toHaveLength(3);
    expect((await renamed.store.readEventRange("recording.copy", 1, Number.MAX_SAFE_INTEGER)).every((event) => event.traceId === "recording.copy")).toBe(true);
  });

  it("records nothing outside a recorded attempt", async () => {
    const recordings = new AutomationStudioGatewayTraceAttemptRecordings();
    const run = await scriptedGatewayRun({ steps: 1, trace: recordings.gatewaySource(undefined) });
    expect(run.status).toBe("succeeded");
    expect(recordings.gatewaySource(undefined).current()).toBeUndefined();
  });
});

describe("an attempt recorded with the Lab's tracing on", () => {
  it("records into the build's traced episode and opens none of its own", async () => {
    let labTraces = 0;
    const host = createAutomationStudioGatewayTraceHost({ enabled: true, pool: () => undefined, options: { newTraceId: () => `trace.lab-${++labTraces}` } });
    cleanups.push(host.uninstall);
    let ownTraces = 0;
    const recordings = new AutomationStudioGatewayTraceAttemptRecordings({ newTraceId: () => `trace.own-${++ownTraces}` });
    const source = recordings.gatewaySource(host.source);
    const build = { projectId: PROJECT, episodeId: "build.lab-1", activity: "exploration" as const, context: { schema: { name: "automation-studio.test-context", version: "1" }, value: {} } };
    let held: AutomationStudioGatewayTraceAttemptRecording | undefined;
    await host.episodes!.run(build, () => recordings.record(target(), async (recording) => {
      held = recording;
      return await scriptedGatewayRun({ steps: 2, trace: source });
    }));
    expect(ownTraces).toBe(0);
    expect(held?.traceId).toBe("trace.lab-1");
    expect(held?.operations()).toHaveLength(2);
    const copy = await admitted(await held!.snapshot({ asTraceId: "recording.lab" }));
    expect(copy.refusal).toBeNull();
    expect(copy.operations).toHaveLength(2);
  });
});
