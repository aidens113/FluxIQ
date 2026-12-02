// @fluxiq-test-group real-sql
// A person imports and exports FluxNode Flows only in projects that person may use (t1114 phase B2), on the real service
// with a scripted model and the lending library (`./two-members.ts`): `home` on an import, on an export by name and on
// an export by a Flow's id is accepted in the person's own project and refused in another member's of the same
// workspace, in words that do not say whether that project exists, with nothing filed there. The local owner keeps the
// existence check alone.
import { afterEach, describe, expect, it, vi } from "vitest";
import { OWNER } from "../../library-lane.ts";
import { ANA, BO, flowsIn, learnAtlas, refused, twoMembers, unchecked } from "./two-members.ts";

vi.setConfig({ testTimeout: 180_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

describe("an import's and an export's home project", () => {
  it("imports into and exports from the person's own project, and is refused in another member's with nothing filed there", async () => {
    const { lane, ana, bo } = await twoMembers(cleanups);
    await lane.run({ spec: unchecked(), inputs: { title: "Atlas" }, context: { home: { projectId: ana } } }, { caller: ANA, ...learnAtlas });
    const exported = await lane.fluxNodes.exportFlow(ANA, "library.find-loans", { pin: false, home: { projectId: ana } });
    if (!exported.ok) throw new Error(JSON.stringify(exported.refusal));
    expect(await lane.fluxNodes.exportFlowById(ANA, { flowId: exported.value.flowId, home: { projectId: ana } })).toMatchObject({ ok: true, value: { flowId: exported.value.flowId } });
    expect(await lane.fluxNodes.importFlow(ANA, { flow: exported.value, name: "library.find-loans-copy", home: { projectId: ana }, replace: false })).toMatchObject({ ok: true, value: { projectId: ana, created: true } });

    const before = await flowsIn(lane, bo);
    expect(await lane.fluxNodes.importFlow(ANA, { flow: exported.value, name: "library.find-loans-copy", home: { projectId: bo }, replace: false })).toEqual(refused("home"));
    expect(await lane.fluxNodes.importFlow(ANA, { flow: exported.value, name: "library.find-loans-copy", home: { projectId: "project.nowhere" }, replace: false })).toEqual(refused("home"));
    expect(await flowsIn(lane, bo)).toEqual(before);

    // Bo's own FluxNode in his project: his to export, never Ana's, by its name or by its Flow's id.
    const bos = await lane.fluxNodes.importFlow(BO, { flow: exported.value, name: "library.bo-loans", home: { projectId: bo }, replace: false });
    if (!bos.ok) throw new Error(JSON.stringify(bos.refusal));
    expect(await lane.fluxNodes.exportFlow(BO, "library.bo-loans", { pin: false, home: { projectId: bo } })).toMatchObject({ ok: true });
    expect(await lane.fluxNodes.exportFlow(ANA, "library.bo-loans", { pin: false, home: { projectId: bo } })).toEqual(refused("home"));
    expect(await lane.fluxNodes.exportFlowById(ANA, { flowId: bos.value.flowId, home: { projectId: bo } })).toEqual(refused("home"));
  });

  it("lets the local owner import into any project that exists", async () => {
    const { lane, ana, bo } = await twoMembers(cleanups);
    await lane.run({ spec: unchecked(), inputs: { title: "Atlas" }, context: { home: { projectId: ana } } }, { caller: ANA, ...learnAtlas });
    const exported = await lane.fluxNodes.exportFlow(ANA, "library.find-loans", { pin: false, home: { projectId: ana } });
    if (!exported.ok) throw new Error(JSON.stringify(exported.refusal));
    expect(await lane.fluxNodes.importFlow(OWNER, { flow: exported.value, name: "library.owner-copy", home: { projectId: bo }, replace: false })).toMatchObject({ ok: true, value: { projectId: bo } });
    expect(await lane.fluxNodes.importFlow(OWNER, { flow: exported.value, name: "library.owner-copy", home: { projectId: "project.nowhere" }, replace: false })).toEqual({ ok: false, refusal: { code: "invalid_request", message: "No project has the id given as home." } });
  });
});
