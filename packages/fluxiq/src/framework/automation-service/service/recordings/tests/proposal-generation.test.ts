// @fluxiq-test-group real-sql
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { IoRegistry } from "../../../../../io/index.ts";
import type { AppendRecordingEntryInput } from "../../../../../flows/authoring/model/index.ts";
import type { AutomationStudioImporterSdkManifest, AutomationStudioRecordingMapperImplementation } from "../../../nodes/index.ts";
import { AutomationStudioNativeNodeRuntime } from "../../../../../runtime/native-nodes/index.ts";
import { AutomationStudioService } from "../../../service.ts";

// `proposal-generation.ts` as the service runs it: one mapper's pass over a
// recording, beside whatever else the process is doing (t1131, B-1). The rows
// run through `AutomationStudioService`, because the service is what starts the
// pass and decides from a proposal's date whether it is still current.

let tempRoot: string;
const services = new Set<AutomationStudioService>();

beforeEach(async () => {
  tempRoot = await mkdtemp(path.join(os.tmpdir(), "fluxiq-recording-pass-"));
});

afterEach(async () => {
  await Promise.all([...services].map((service) => service.close()));
  services.clear();
  await rm(tempRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 25 });
});

// One action input and its output, and the one mapper a row supplies.
async function projectWithMapper(mapper: AutomationStudioRecordingMapperImplementation): Promise<{ service: AutomationStudioService; projectId: string }> {
  const io = new IoRegistry();
  io.registerInput("example", { definition: { id: "clicked", title: "Clicked", role: "action", outputId: "click" }, mode: "stream", subscribe: () => () => undefined });
  io.registerOutput("example", { definition: { id: "click", title: "Click" }, mode: "request", dispatch: (request) => ({ ok: true, domainId: "example", outputId: request.outputId, payload: {} }) });
  const manifest: AutomationStudioImporterSdkManifest = { schemaVersion: "0.1", sdkVersion: "0.1", packageId: "example.importer", packageVersion: "1.0.0", domainId: "example", nodes: [], recordingMappers: [{ id: "click-mapper", version: "1.0.0", description: "Maps clicks", outputIds: ["click"] }] };
  const runtime = new AutomationStudioNativeNodeRuntime().register(manifest, { packageId: "example.importer", packageVersion: "1.0.0", implementations: {}, recordingMappers: { "click-mapper": mapper } });
  const service = new AutomationStudioService({ dataDir: tempRoot }).bindIoRuntime(io, "example").bindNativeNodeRuntime(runtime);
  services.add(service);
  const project = await service.createProject({ name: "Recording pass", domainId: "example" });
  return { service, projectId: project.id };
}

function clicks(count: number, from = 0): AppendRecordingEntryInput[] {
  return Array.from({ length: count }, (_, step) => ({ type: "observation", observationType: "clicked", payload: { inputId: "clicked", step: from + step } }));
}

async function recordClicks(service: AutomationStudioService, projectId: string, recordingId: string, count: number): Promise<string> {
  const recording = await service.createRecording({ description: "Shows the steps the automation repeats.", projectId, recordingId, domainId: "example", initialState: { timestamp: 1, namespaces: {} } });
  await service.appendRecordingEvents({ projectId, recordingId: recording.recordingId, entries: clicks(count) });
  return recording.recordingId;
}

describe("one mapper's pass over a recording", () => {
  it("t1131 B-1: gives the rest of the process a turn between two entries, though the mapper answers at once", async () => {
    // Other work of the process: something that asks for a turn of the event loop again each time it is given one.
    let turns = 0;
    let other: NodeJS.Immediate | undefined;
    const takeTurn = (): void => {
      turns += 1;
      other = setImmediate(takeTurn);
    };
    const turnsAtEntry: number[] = [];
    // A mapper whose answer is there at once: it waits for nothing.
    const { service, projectId } = await projectWithMapper(() => {
      turnsAtEntry.push(turns);
      return { outputId: "click", parameters: {}, sourceInputIds: ["clicked"] };
    });
    const recordingId = await recordClicks(service, projectId, "recording.turns", 24);
    other = setImmediate(takeTurn);
    try {
      const { proposals } = await service.createRecordingFlowProposals({ projectId, recordingId });
      expect(proposals[0]?.candidates).toHaveLength(24);
    } finally {
      clearImmediate(other);
    }
    expect(turnsAtEntry).toHaveLength(24);
    const gaps = turnsAtEntry.slice(1).map((at, index) => at - turnsAtEntry[index]!);
    expect(Math.min(...gaps), `turns the other work had between each two entries: ${gaps.join(", ")}`).toBeGreaterThan(0);
  });

  it("t1131 B-1: dates its proposal from before it began, so an entry recorded while it ran makes the proposal stale", async () => {
    let seen = 0;
    let reachedThird!: () => void;
    const third = new Promise<void>((resolve) => { reachedThird = resolve; });
    let carryOn!: () => void;
    const held = new Promise<void>((resolve) => { carryOn = resolve; });
    let hold = true;
    const { service, projectId } = await projectWithMapper(async () => {
      seen += 1;
      if (hold && seen === 3) {
        reachedThird();
        await held;
      }
      return { outputId: "click", parameters: {}, sourceInputIds: ["clicked"] };
    });
    const recordingId = await recordClicks(service, projectId, "recording.dated", 6);
    const first = service.createRecordingFlowProposals({ projectId, recordingId });
    await third;
    // Later on the clock than the pass's start, and recorded before the pass ends.
    await wait(20);
    await service.appendRecordingEvents({ projectId, recordingId, entries: clicks(1, 6) });
    await wait(20);
    hold = false;
    carryOn();
    const made = await first;
    expect(made.proposals[0]?.candidates, "the pass maps the recording as it was when the pass began").toHaveLength(6);
    expect(seen).toBe(6);
    const again = await service.createRecordingFlowProposals({ projectId, recordingId });
    expect(seen, "the proposal made without the seventh entry is not taken for a current one").toBe(6 + 7);
    expect(again.proposals[0]?.proposalId).not.toBe(made.proposals[0]?.proposalId);
    expect(again.proposals[0]?.candidates).toHaveLength(7);
    // And with nothing recorded since, the proposal stands.
    await service.createRecordingFlowProposals({ projectId, recordingId });
    expect(seen).toBe(6 + 7);
  });
});
