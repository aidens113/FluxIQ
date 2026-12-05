// Two traces of one attempt as one: what it did before it waited, then what it did once it was
// carried on (t1138). An attempt has one recording, and a reader that admits a trace (the state
// engine, the matcher) reads the joined one exactly as it reads one recorded in a single piece.
//
// - **In order.** The later trace's events follow the earlier one's last, numbered on from it. The
//   manifest is the earlier one's, with the later's artifacts, checkpoints, losses, streams and end.
// - **The same client.** Each trace names its sessions itself. The one the later commands went to
//   is the one the earlier commands went to, carried on: a client that came back, on a connection of
//   its own or under another Core, is the client the attempt was using. Any other keeps a name apart.
// - **The wait is not in it.** The later trace's clock goes on from the last thing the client told the
//   earlier one. What the attempt recorded is its own work; hours of waiting replayed on a run's
//   clock would time out every command the run had open.
// - **What the client shows as it goes on.** Core held it when the later trace claimed the session
//   (`session.claimed`, `held`), because the client sent it before. A claim record is fed to nobody,
//   so in the joined trace each held update follows the claim as the update it was, at the very time
//   the earlier trace ends: otherwise a run answered from the recording would still stand on what was
//   shown before the wait.
//
// Both traces are closed, and both are only read. Two recorded under other contracts are refused.

import { ClientGatewayTraceMemoryStore, CLIENT_GATEWAY_PROTOCOL_VERSION, CLIENT_GATEWAY_TRACE_TAP_STREAMS, type ClientGatewayTraceEvent, type ClientGatewayTraceManifest, type ClientGatewayTraceStore } from "../../../../client-gateway/index.ts";
import type { AutomationStudioGatewayTraceSource } from "./recording.ts";
import { AutomationStudioGatewayTraceRecordingInputs } from "./trace-inputs.ts";

const CLAIMED = "session.claimed";
const COMMAND = "server.execute_action";
const STATE_UPDATE = "client.state_update";

type Read = { readonly source: AutomationStudioGatewayTraceSource; readonly manifest: ClientGatewayTraceManifest; readonly events: readonly ClientGatewayTraceEvent[] };

/** Writes `earlier` with `later` joined on into `into` (a new memory store when none is given) under `asTraceId`, closed, and answers where it is. */
export async function automationStudioGatewayTraceJoinedCopy(input: {
  earlier: AutomationStudioGatewayTraceSource;
  later: AutomationStudioGatewayTraceSource;
  asTraceId: string;
  into?: ClientGatewayTraceStore | undefined;
  recordingInputs?: Readonly<Record<string, unknown>> | undefined;
}): Promise<AutomationStudioGatewayTraceSource> {
  const { asTraceId } = input;
  const into = input.into ?? new ClientGatewayTraceMemoryStore();
  const earlier = await read(input.earlier);
  const later = await read(input.later);
  const other = contractsApart(earlier.manifest, later.manifest);
  if (other !== undefined) throw new Error(`trace ${later.manifest.traceId} cannot be joined to ${earlier.manifest.traceId}: they were recorded under other versions of ${other}`);
  const from = Math.max(earlier.manifest.completeness.lastSequence, earlier.events.at(-1)?.sequence ?? 0);
  const fromMs = Math.max(0, ...earlier.events.filter((event) => event.kind === "inbound" || event.kind === "artifact").map((event) => event.time.logicalMs));
  const joined = laterEvents(later, { from, fromMs, asTraceId, episodeId: earlier.manifest.episodeId, sessions: sessionNames(earlier.events, later.events) });
  const movedTo = (sequence: number): number => joined.sequences.get(sequence) ?? from + sequence;
  for (const { source, manifest } of [earlier, later]) {
    for (const entry of manifest.artifacts) {
      const bytes = await source.store.readArtifact(source.traceId, entry.id);
      if (bytes === undefined) throw new Error(`artifact ${entry.id} of trace ${source.traceId} went missing while it was joined`);
      await into.writeArtifact(asTraceId, entry.id, bytes);
    }
  }
  const events = [...earlier.events.map((event) => ({ ...event, traceId: asTraceId })), ...joined.events];
  if (events.length > 0) await into.appendEvents(asTraceId, events);
  const losses = [...earlier.manifest.completeness.losses.map((loss) => (loss.range.to === null ? { ...loss, range: { from: loss.range.from, to: from } } : loss)), ...later.manifest.completeness.losses.map((loss) => ({ ...loss, range: { from: movedTo(loss.range.from), to: loss.range.to === null ? null : movedTo(loss.range.to) } }))];
  const incomplete = losses.length > 0 || earlier.manifest.completeness.status === "incomplete" || later.manifest.completeness.status === "incomplete";
  const recordingInputs = input.recordingInputs ?? AutomationStudioGatewayTraceRecordingInputs.fromManifest(earlier.manifest) ?? AutomationStudioGatewayTraceRecordingInputs.fromManifest(later.manifest);
  const context = AutomationStudioGatewayTraceRecordingInputs.withContext(earlier.manifest.context, recordingInputs);
  await into.writeManifest({
    ...earlier.manifest,
    traceId: asTraceId,
    context,
    streams: [...new Set([...earlier.manifest.streams, ...later.manifest.streams])],
    artifacts: [...earlier.manifest.artifacts, ...later.manifest.artifacts.map((entry) => ({ ...entry, sequence: movedTo(entry.sequence) }))],
    checkpoints: [...earlier.manifest.checkpoints, ...later.manifest.checkpoints.map((checkpoint) => ({ ...checkpoint, sequence: movedTo(checkpoint.sequence) }))],
    completeness: { status: incomplete ? "incomplete" : "complete", lastSequence: Math.max(movedTo(later.manifest.completeness.lastSequence), events.at(-1)?.sequence ?? 0), losses },
    closedAt: later.manifest.closedAt,
    terminationReason: later.manifest.terminationReason,
    terminationDetail: later.manifest.terminationDetail
  });
  return { store: into, traceId: asTraceId };
}

async function read(source: AutomationStudioGatewayTraceSource): Promise<Read> {
  const manifest = await source.store.readManifest(source.traceId);
  if (manifest === undefined) throw new Error(`trace ${source.traceId} has no manifest to join`);
  if (manifest.closedAt === null) throw new Error(`trace ${source.traceId} is still open, so it cannot be joined`);
  return { source, manifest, events: await source.store.readEventRange(source.traceId, 1, Number.MAX_SAFE_INTEGER) };
}

/** The first contract the two traces were not recorded under alike, or nothing. */
function contractsApart(earlier: ClientGatewayTraceManifest, later: ClientGatewayTraceManifest): string | undefined {
  if (earlier.traceSchemaVersion !== later.traceSchemaVersion) return "the trace schema";
  if (earlier.captureBoundaryVersion !== later.captureBoundaryVersion) return "the capture boundary";
  return [...new Set([...Object.keys(earlier.contractVersions), ...Object.keys(later.contractVersions)])].find((name) => earlier.contractVersions[name] !== later.contractVersions[name]);
}

/** What each of the later trace's sessions is called in the joined one (header). */
function sessionNames(earlier: readonly ClientGatewayTraceEvent[], later: readonly ClientGatewayTraceEvent[]): ReadonlyMap<string, string> {
  const taken = new Set(earlier.flatMap((event) => (event.session === undefined ? [] : [event.session])));
  const before = commanded(earlier);
  const after = commanded(later);
  const names = new Map<string, string>();
  if (before.length === 1 && after.length === 1) names.set(after[0]!, before[0]!);
  for (const event of later) {
    const { session } = event;
    if (session === undefined || names.has(session)) continue;
    let name = session;
    for (let next = taken.size + 1; taken.has(name); next += 1) name = `session-${next}`;
    taken.add(name);
    names.set(session, name);
  }
  return names;
}

/** The sessions a trace's commands went to. */
function commanded(events: readonly ClientGatewayTraceEvent[]): readonly string[] {
  return [...new Set(events.flatMap((event) => (event.kind === "outbound" && event.messageType === COMMAND && event.session !== undefined ? [event.session] : [])))];
}

/** The later trace's events as they stand in the joined one, and where each of its sequences went. */
function laterEvents(later: Read, at: { from: number; fromMs: number; asTraceId: string; episodeId: string; sessions: ReadonlyMap<string, string> }): { events: ClientGatewayTraceEvent[]; sequences: ReadonlyMap<number, number> } {
  const events: ClientGatewayTraceEvent[] = [];
  const sequences = new Map<number, number>();
  // What was held is carried on as updates, so every sequence after a claim moves past them.
  let shift = at.from;
  for (const event of later.events) {
    const sequence = event.sequence + shift;
    sequences.set(event.sequence, sequence);
    const moved: ClientGatewayTraceEvent = {
      ...event,
      traceId: at.asTraceId,
      sequence,
      time: { ...event.time, logicalMs: at.fromMs + event.time.logicalMs },
      provenance: { ...event.provenance, episodeId: at.episodeId },
      ...(event.session === undefined ? {} : { session: at.sessions.get(event.session) ?? event.session })
    };
    events.push(moved);
    for (const payload of heldAt(event)) {
      shift += 1;
      events.push(heldUpdate(moved, event.sequence + shift, at.fromMs, payload));
    }
  }
  return { events, sequences };
}

/** What Core held for the session when this event claimed it. */
function heldAt(event: ClientGatewayTraceEvent): readonly unknown[] {
  if (event.kind !== "lifecycle" || event.messageType !== CLAIMED || event.payload.encoding !== "json") return [];
  const value = event.payload.value;
  const held = typeof value === "object" && value !== null && "held" in value ? value.held : undefined;
  return Array.isArray(held) ? held : [];
}

/** One held update as the message it was: it arrived before the trace began, and is fed as the attempt goes on. */
function heldUpdate(claim: ClientGatewayTraceEvent, sequence: number, atMs: number, payload: unknown): ClientGatewayTraceEvent {
  const id = `${claim.eventId}.held-${sequence}`;
  const message = { id, type: STATE_UPDATE, protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION, timestamp: 0, payload };
  return {
    ...claim,
    eventId: id,
    stream: CLIENT_GATEWAY_TRACE_TAP_STREAMS.gateway,
    sequence,
    source: { id: null, sequence: null },
    time: { ...claim.time, logicalMs: atMs },
    kind: "inbound",
    messageType: STATE_UPDATE,
    correlation: { commandId: null, recordingId: null, causationEventId: null, owner: null, observationRevision: null, baseRevision: null },
    payloadSchema: null,
    payload: { encoding: "text", text: JSON.stringify(message) },
    artifactIds: [],
    referencedDigests: []
  };
}
