// Two traces of one attempt joined as one (`../joined-copy.ts`): what it did before it waited, then what it did after, read
// back as one closed trace the matcher admits, with its commands in order and to one client.
import { describe, expect, it } from "vitest";
import { admitClientGatewayTraceForMatching, CLIENT_GATEWAY_PROTOCOL_VERSION, CLIENT_GATEWAY_TRACE_CAPTURE_BOUNDARY_VERSION, CLIENT_GATEWAY_TRACE_SCHEMA_VERSION, ClientGatewayTraceMemoryStore, type ClientGatewayTraceEvent } from "../../../../../client-gateway/index.ts";
import { AutomationStudioGatewayTraceAttemptRecordings, automationStudioGatewayTraceJoinedCopy, type AutomationStudioGatewayTraceAttemptRecording, type AutomationStudioGatewayTraceSource } from "../index.ts";
import { scriptedGatewayRun } from "./scripted-gateway.ts";

const CONTRACTS = {
  "client-gateway.protocol": CLIENT_GATEWAY_PROTOCOL_VERSION,
  "client-gateway.trace-schema": String(CLIENT_GATEWAY_TRACE_SCHEMA_VERSION),
  "client-gateway.trace-capture-boundary": String(CLIENT_GATEWAY_TRACE_CAPTURE_BOUNDARY_VERSION)
};

/** One segment's trace, of `steps` commands. */
async function segment(traceId: string, steps: number, startsAt: number): Promise<AutomationStudioGatewayTraceSource> {
  let now = startsAt;
  const recordings = new AutomationStudioGatewayTraceAttemptRecordings({ newTraceId: () => traceId, now: () => (now += 10) });
  let held: AutomationStudioGatewayTraceAttemptRecording | undefined;
  await recordings.record({ projectId: "project.joined", flowId: "flow.1", episodeId: `build.${traceId}`, context: {} }, async (recording) => {
    held = recording;
    await scriptedGatewayRun({ steps, trace: recordings.gatewaySource(undefined), extra: () => ({ segment: traceId }) });
  });
  return await held!.snapshot();
}

/** `source` with its events changed, as another client's trace would have them. */
async function changed(source: AutomationStudioGatewayTraceSource, change: (event: ClientGatewayTraceEvent) => ClientGatewayTraceEvent): Promise<AutomationStudioGatewayTraceSource> {
  const store = new ClientGatewayTraceMemoryStore();
  await store.appendEvents(source.traceId, (await source.store.readEventRange(source.traceId, 1, Number.MAX_SAFE_INTEGER)).map(change));
  await store.writeManifest((await source.store.readManifest(source.traceId))!);
  return { store, traceId: source.traceId };
}

const admitted = async (source: AutomationStudioGatewayTraceSource) => await admitClientGatewayTraceForMatching({ store: source.store, traceId: source.traceId, contractVersions: CONTRACTS });
const eventsOf = async (source: AutomationStudioGatewayTraceSource) => await source.store.readEventRange(source.traceId, 1, Number.MAX_SAFE_INTEGER);

describe("two traces of one attempt, joined", () => {
  it("read as one: numbered on, admitted, its commands in order, and the wait between them left out", async () => {
    const earlier = await segment("trace.one", 2, 1_000_000);
    const later = await segment("trace.two", 1, 90_000_000);
    const joined = await automationStudioGatewayTraceJoinedCopy({ earlier, later, asTraceId: "recording.joined" });
    const admission = await admitted(joined);
    expect(admission.refusal).toBeNull();
    expect(admission.operations.map((operation) => (operation.compared.parameters as { segment: string }).segment)).toEqual(["trace.one", "trace.one", "trace.two"]);
    const events = await eventsOf(joined);
    expect(events.map((event) => event.sequence)).toEqual(events.map((_, index) => index + 1));
    expect(events.every((event) => event.traceId === "recording.joined")).toBe(true);
    const times = [...admission.deliveries.opening, ...admission.deliveries.segments.flat()].map((delivery) => delivery.atMs);
    expect(times).toEqual([...times].sort((left, right) => left - right));
    expect(events.at(-1)!.time.logicalMs).toBeLessThan(10_000);
    // It is the earlier one carried on: its identity and start, and the later one's end.
    const [whole, first, last] = await Promise.all([joined, earlier, later].map((each) => each.store.readManifest(each.traceId)));
    expect(whole).toMatchObject({ traceId: "recording.joined", episodeId: first!.episodeId, startedAt: first!.startedAt, closedAt: last!.closedAt, origin: { kind: "live" }, completeness: { status: "complete", losses: [] } });
  });

  it("are one client's where each segment's commands went to one, on a connection of its own", async () => {
    const earlier = await segment("trace.one", 1, 1_000_000);
    // The client came back as the second session its own trace met; another session it met first keeps a name apart.
    const second = await segment("trace.two", 1, 90_000_000);
    const later = await changed(second, (event) => (event.session === undefined ? event : { ...event, session: "session-2" }));
    const admission = await admitted(await automationStudioGatewayTraceJoinedCopy({ earlier, later, asTraceId: "recording.joined" }));
    expect(admission.refusal).toBeNull();
    // The client carried on is the one line of one session: the later session takes the earlier one's name.
    expect(admission.sessions).toEqual(["session-1"]);
    expect(admission.operations).toHaveLength(2);
  });

  it("feed what Core held as the attempt went on, which the later trace only says in its claim", async () => {
    const earlier = await segment("trace.one", 1, 1_000_000);
    const held = [{ state: { screen: "after the wait" }, metadata: { domainId: "fixture" } }];
    const later = await changed(await segment("trace.two", 1, 90_000_000), (event) => (event.messageType === "session.claimed" && event.payload.encoding === "json" ? { ...event, payload: { encoding: "json", value: { ...(event.payload.value as object), held } } } : event));
    const admission = await admitted(await automationStudioGatewayTraceJoinedCopy({ earlier, later, asTraceId: "recording.joined" }));
    expect(admission.refusal).toBeNull();
    // After the last answer before the wait, and ahead of the first command after it.
    const fed = admission.deliveries.segments[0]!.flatMap((delivery) => (delivery.kind === "input" && delivery.event.messageType === "client.state_update" && delivery.event.payload.encoding === "text" ? [JSON.parse(delivery.event.payload.text) as { payload: unknown }] : []));
    expect(fed.map((message) => message.payload)).toEqual(held);
  });

  it("are refused where they were recorded under other contracts", async () => {
    const earlier = await segment("trace.one", 1, 1_000_000);
    const later = await segment("trace.two", 1, 90_000_000);
    const store = new ClientGatewayTraceMemoryStore();
    const manifest = (await later.store.readManifest(later.traceId))!;
    await store.writeManifest({ ...manifest, contractVersions: { ...manifest.contractVersions, "client-gateway.protocol": "0" } });
    await expect(automationStudioGatewayTraceJoinedCopy({ earlier, later: { store, traceId: later.traceId }, asTraceId: "recording.joined" })).rejects.toThrow(/other versions of client-gateway.protocol/u);
  });
});
