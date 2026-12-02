// @fluxiq-test-group real-sql
// A person's FluxNode runs stay in projects that person may use (t1114 phase B2), on the real service with a scripted
// model and the lending library (`./two-members.ts`): a run that names a home (`context.home`), a run by a Flow's id and
// a run filed under a Flow (`context.flowId`), and the run a resume continues, are accepted in the person's own project
// and refused in another member's of the same workspace, in words that do not say whether that project exists, with
// nothing made there.
import { fluxNodeSpecSchema, type FluxNodeRunRequest } from "@fluxiq/contracts/fluxnode";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ANA, flowsIn, learnAtlas, refused, twoMembers, unchecked } from "./two-members.ts";

vi.setConfig({ testTimeout: 180_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

describe("a run's home project", () => {
  it("runs in the person's own project, and is refused in another member's with nothing made there", async () => {
    const { lane, ana, bo } = await twoMembers(cleanups);
    const mine = await lane.run({ spec: unchecked(), inputs: { title: "Atlas" }, context: { home: { projectId: ana } } }, { caller: ANA, ...learnAtlas });
    expect(mine.result).toMatchObject({ status: "achieved", path: "explored", projectId: ana });

    const before = await flowsIn(lane, bo);
    expect(await lane.fluxNodes.start(ANA, { spec: fluxNodeSpecSchema.parse(unchecked({ name: "library.into-bo" })), inputs: { title: "Atlas" }, context: { home: { projectId: bo } } } as FluxNodeRunRequest)).toEqual(refused("context.home"));
    expect(await lane.fluxNodes.start(ANA, { name: "library.find-loans", inputs: { title: "Atlas" }, context: { home: { projectId: bo } } } as FluxNodeRunRequest)).toEqual(refused("context.home"));
    // A project that does not exist reads the same to a person.
    expect(await lane.fluxNodes.start(ANA, { name: "library.find-loans", inputs: { title: "Atlas" }, context: { home: { projectId: "project.nowhere" } } } as FluxNodeRunRequest)).toEqual(refused("context.home"));
    expect(await flowsIn(lane, bo)).toEqual(before);
    const listed = await lane.fluxNodes.list(ANA, { limit: 20 });
    expect(listed.ok && listed.value.runs.map((run) => run.runId)).toEqual([mine.result.runId]);
  });

  it("runs a Flow of the person's own by its id, and refuses one in another member's project without binding it", async () => {
    const { lane, ana, bo } = await twoMembers(cleanups);
    const anaFlow = await lane.service.createFlow({ projectId: ana, name: "Loans I keep an eye on" });
    const boFlow = await lane.service.createFlow({ projectId: bo, name: "Bo's loans" });
    await lane.run({ spec: unchecked({ name: "panel.loans" }), inputs: { title: "Atlas" }, context: { home: { projectId: ana }, flowId: anaFlow.flowId } }, { caller: ANA, ...learnAtlas });
    const ran = await lane.run({ flow: { flowId: anaFlow.flowId }, inputs: { title: "Clock" }, context: { home: { projectId: ana } } }, { caller: ANA });
    expect(ran.result).toMatchObject({ status: "achieved", path: "replayed", flowId: anaFlow.flowId, projectId: ana, cost: { calls: 0 } });

    expect(await lane.fluxNodes.start(ANA, { flow: { flowId: boFlow.flowId, start: "library://account" }, context: { home: { projectId: bo } } } as FluxNodeRunRequest)).toEqual(refused("context.home"));
    // Nor may a run be filed under another member's Flow.
    expect(await lane.fluxNodes.start(ANA, { spec: fluxNodeSpecSchema.parse(unchecked({ name: "panel.bo-loans" })), inputs: { title: "Atlas" }, context: { home: { projectId: bo }, flowId: boFlow.flowId } } as FluxNodeRunRequest)).toEqual(refused("context.home"));
    expect((await lane.service.getFlow(bo, boFlow.flowId)).metadata?.fluxNode).toBeUndefined();
    expect(await flowsIn(lane, bo)).toEqual([boFlow.flowId]);
  });

  it("continues a run only while its home is still one the person may use", async () => {
    const { lane, ana, owners } = await twoMembers(cleanups);
    // Ana stops her own run as it starts, so it can be carried on.
    const stopped = await lane.run({ spec: unchecked(), inputs: { title: "Atlas" }, context: { home: { projectId: ana } } }, { caller: ANA, onStarted: async (state) => { await lane.fluxNodes.stop(ANA, state.runId, {}); } });
    const resumeHandle = stopped.result.resumeHandle;
    if (resumeHandle === undefined) throw new Error("a run its person stopped has a resume handle");

    owners.set(ana, "user.bo");
    expect(await lane.fluxNodes.start(ANA, { resumeHandle } as FluxNodeRunRequest)).toEqual({ ok: false, refusal: { code: "invalid_request", message: "This run's home project is not one you may use now, so it cannot be continued." } });
    owners.set(ana, "user.ana");
    const resumed = await lane.run({ resumeHandle }, { caller: ANA, ...learnAtlas });
    expect(resumed.result).toMatchObject({ status: "achieved", projectId: ana });
  });
});
