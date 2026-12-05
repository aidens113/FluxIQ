// @fluxiq-test-group real-sql
// WE-2: a run with no home that names recordings as evidence links them to its Flow's goal in the FluxNodes project, so
// the build reads them beside the goal, as a home project's generation goal links them; a later run naming none keeps them.
import { fluxNodeSpecSchema } from "@fluxiq/contracts/fluxnode";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FluxNodeOwnerFlows } from "../owner-flows.ts";
import { findLoansSpec, fluxNodeLane } from "./library-lane.ts";

vi.setConfig({ testTimeout: 180_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

describe("a FluxNode's goal in the FluxNodes project", () => {
  it("links the recordings a run names as evidence, keeps them for a run that names none, and writes nothing when nothing changed", async () => {
    const lane = await fluxNodeLane(cleanups);
    const flows = new FluxNodeOwnerFlows(lane.service, "library", () => 1);
    const { registered } = await flows.register(fluxNodeSpecSchema.parse(findLoansSpec({ options: { judge: "off", retries: 3 } })));
    const instructionId = `instruction.fluxnode.${registered.flowId}`;

    await flows.instruct(registered, "List every loan whose title has Dune.", ["recording.person.1"]);
    expect(await lane.service.getFlowInstruction(registered.projectId, instructionId)).toMatchObject({ body: "List every loan whose title has Dune.", linkedRecordingIds: ["recording.person.1"] });

    const save = vi.spyOn(lane.service, "saveFlowInstruction");
    await flows.instruct(registered, "List every loan whose title has Dune.", ["recording.person.1"]);
    expect(save).not.toHaveBeenCalled();

    await flows.instruct(registered, "List every loan whose title has Emma.");
    expect(await lane.service.getFlowInstruction(registered.projectId, instructionId)).toMatchObject({ body: "List every loan whose title has Emma.", linkedRecordingIds: ["recording.person.1"] });

    await flows.instruct(registered, "List every loan whose title has Emma.", ["recording.person.2"]);
    expect(await lane.service.getFlowInstruction(registered.projectId, instructionId)).toMatchObject({ linkedRecordingIds: ["recording.person.2"] });
  });
});
