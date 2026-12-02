// A recording a domain's acts could not begin in (it holds no screen to find the Flow's steps in, as
// an older recording does not) is not covered: the engine says so plainly and carries on. It is
// never a failure of the recording, so it never fails the run (`../engine.ts`, `../after-draft.ts`).
import { afterEach, describe, expect, it } from "vitest";
import type { FluxIQRuntimeAdapter } from "../../../../../../runtime/index.ts";
import { runAutomationStudioAnswerFirstOfflineEngine, automationStudioAnswerFirstOfflineWorld } from "../index.ts";
import { engineInputOf, twoRecordings } from "./offline-fixture.ts";

let fixture: Awaited<ReturnType<typeof twoRecordings>> | undefined;

afterEach(async () => {
  await fixture?.close();
  fixture = undefined;
});

/** A runtime adapter that does nothing: the world only registers it. */
const NO_ACTS: FluxIQRuntimeAdapter = { adapterId: "offline.test.acts", label: "Test acts", transport: "direct", capabilities: () => [], execute: async () => ({ commandId: "none", status: "rejected" }) };

const WHY ="This recording does not hold the screen its first step began on, so the offline engine cannot find the Flow's steps in it.";

describe("a recording the domain's acts could not begin in", () => {
  it("is reported as not covered, with the domain's words, and the other recordings still run", async () => {
    fixture = await twoRecordings();
    const input = engineInputOf(fixture.ready, fixture, 1);
    let worlds = 0;
    const report = await runAutomationStudioAnswerFirstOfflineEngine({
      ...input,
      // The first recording's world has nothing to begin in; the second's has.
      world: (source) => {
        const made = input.world(source);
        worlds += 1;
        return worlds === 1 ? { ...made, notCoveredWhy: () => WHY } : made;
      }
    });
    expect(report.recordings.map((each) => [each.recordingId, each.status])).toEqual([["recording.ready", "not_covered"], ["recording.late", "failed"]]);
    expect(report.recordings[0]).toMatchObject({ why: WHY, steps: [] });
    expect(report).toMatchObject({ passed: 0, failed: 1, notCovered: 1, notRun: 0 });
  });

  it("leaves the run with no failure when every recording is one the acts could not begin in", async () => {
    fixture = await twoRecordings();
    const input = engineInputOf(fixture.ready, fixture, 1);
    const report = await runAutomationStudioAnswerFirstOfflineEngine({ ...input, world: (source) => ({ ...input.world(source), notCoveredWhy: () => WHY }) });
    expect(report).toMatchObject({ passed: 0, failed: 0, notCovered: 2, notRun: 0, verdict: "inconclusive", flags: 0 });
  });

  it("is said by the world from what its acts say", async () => {
    fixture = await twoRecordings();
    const input = engineInputOf(fixture.ready, fixture, 1);
    const base = input.world({ store: fixture.ready.store, traceId: "trace" });
    const world = automationStudioAnswerFirstOfflineWorld({
      collaborators: { getFlow: async () => await fixture!.ready.ports.parentFlow(), dependencyDigest: async () => "base", catalogue: () => ({ listPublishedFlowSnapshots: async () => [], listFlowPublicationRecords: async () => [] }), executor: () => ({ io: { io: fixture!.ready.io, domainId: "example" }, runtimeService: fixture!.ready.runtimeService, nativeNodeRuntime: undefined, hostRuntime: undefined }) },
      projectId: fixture.ready.ports.projectId, flowId: fixture.ready.ports.flowId, sourceInstructionIds: [], registry: fixture.ready.ports.registry!, resolution: fixture.ready.ports.resolution,
      acts: () => ({ adapter: NO_ACTS, close: () => undefined, notCoveredWhy: () => WHY })
    });
    expect(world.notCoveredWhy?.()).toBe(WHY);
    expect(base.notCoveredWhy?.()).toBeUndefined();
    await world.close();
    await base.close();
  });
});
