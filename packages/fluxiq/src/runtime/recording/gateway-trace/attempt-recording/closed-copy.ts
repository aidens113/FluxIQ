// A closed copy of a trace, for a reader that admits only closed traces (the state engine, the
// matcher) or a store that keeps it under another id (a Flow's recordings).
//
// A closed trace is copied as it is. An open one -- an attempt's recording while the attempt is
// still going -- is copied as it stood when it was last flushed: the events the store holds, up
// to the first one that names an artifact the store does not hold yet, closed `completed` with
// a detail saying it is a copy of an open recording. Its own losses stay declared, so a trace the
// recorder already called incomplete is never made to read complete.
//
// `asTraceId` renames the copy: every event and the manifest carry the new id, nothing else is
// changed. The source store is only read.

import { ClientGatewayTraceMemoryStore, type ClientGatewayTraceEvent, type ClientGatewayTraceLoss, type ClientGatewayTraceManifest, type ClientGatewayTraceStore } from "../../../../client-gateway/index.ts";
import { AutomationStudioGatewayTraceRecordingInputs } from "./trace-inputs.ts";

const OPEN_COPY_DETAIL = "a copy of a recording that was still open, as it stood when copied";

/**
 * Copies `traceId` from `store` into `into` (a new memory store when none is given) under
 * `asTraceId` (the same id when none is given), closed, and answers the store it went into.
 * Throws when the source holds no manifest for the trace.
 */
export async function automationStudioGatewayTraceClosedCopy(input: {
  store: ClientGatewayTraceStore;
  traceId: string;
  asTraceId?: string;
  into?: ClientGatewayTraceStore;
  now: () => number;
  recordingInputs?: Readonly<Record<string, unknown>> | undefined;
}): Promise<ClientGatewayTraceStore> {
  const { store, traceId } = input;
  const asTraceId = input.asTraceId ?? traceId;
  const into = input.into ?? new ClientGatewayTraceMemoryStore();
  const manifest = await store.readManifest(traceId);
  if (manifest === undefined) throw new Error(`trace ${traceId} has no manifest to copy`);
  const stored = await store.readEventRange(traceId, 1, Number.MAX_SAFE_INTEGER);
  const held = new Map((await store.listArtifacts(traceId)).map((artifact) => [artifact.id, artifact]));
  const inventory = new Set(manifest.artifacts.filter((entry) => held.has(entry.id)).map((entry) => entry.id));
  const events = manifest.closedAt === null ? upToMissingArtifact(stored, inventory) : stored;
  const lastSequence = events.at(-1)?.sequence ?? 0;
  for (const entry of manifest.artifacts) {
    if (!inventory.has(entry.id) || entry.sequence > lastSequence) continue;
    const bytes = await store.readArtifact(traceId, entry.id);
    if (bytes === undefined) throw new Error(`artifact ${entry.id} of trace ${traceId} went missing while it was copied`);
    await into.writeArtifact(asTraceId, entry.id, bytes);
  }
  if (events.length > 0) await into.appendEvents(asTraceId, events.map((event) => renamed(event, asTraceId)));
  const copied = manifest.closedAt === null ? closedAt(manifest, lastSequence, inventory, input.now) : manifest;
  const context = AutomationStudioGatewayTraceRecordingInputs.withContext(copied.context, input.recordingInputs);
  await into.writeManifest({ ...copied, traceId: asTraceId, context });
  return into;
}

/** The events before the first one naming an artifact the copy cannot carry. */
function upToMissingArtifact(events: readonly ClientGatewayTraceEvent[], inventory: ReadonlySet<string>): readonly ClientGatewayTraceEvent[] {
  const cut = events.findIndex((event) => event.artifactIds.some((artifactId) => !inventory.has(artifactId)));
  return cut === -1 ? events : events.slice(0, cut);
}

/** The open manifest closed at `lastSequence`: only what the copy holds, its losses kept. */
function closedAt(manifest: ClientGatewayTraceManifest, lastSequence: number, inventory: ReadonlySet<string>, now: () => number): ClientGatewayTraceManifest {
  const losses = manifest.completeness.losses.flatMap((loss) => closedLoss(loss, lastSequence));
  return {
    ...manifest,
    artifacts: manifest.artifacts.filter((entry) => inventory.has(entry.id) && entry.sequence <= lastSequence),
    checkpoints: manifest.checkpoints.filter((checkpoint) => checkpoint.sequence <= lastSequence),
    completeness: { status: losses.length > 0 ? "incomplete" : "complete", lastSequence, losses },
    closedAt: new Date(now()).toISOString(),
    terminationReason: "completed",
    terminationDetail: OPEN_COPY_DETAIL
  };
}

/** A loss as the copy holds it: one past the copy's end is not the copy's, an open-ended one ends at it. */
function closedLoss(loss: ClientGatewayTraceLoss, lastSequence: number): ClientGatewayTraceLoss[] {
  if (loss.range.from > lastSequence) return [];
  if (loss.range.to !== null && loss.range.to <= lastSequence) return [loss];
  return [{ ...loss, range: { from: loss.range.from, to: lastSequence } }];
}

function renamed(event: ClientGatewayTraceEvent, traceId: string): ClientGatewayTraceEvent {
  return event.traceId === traceId ? event : { ...event, traceId };
}
