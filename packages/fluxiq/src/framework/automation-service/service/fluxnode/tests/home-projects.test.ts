// @fluxiq-test-group real-sql
// A person's home project (t1114 I-2 `context.home`), on the real service with a scripted model and the lending
// library (`./library-lane.ts`): the Flow lives there, one per name; a words-keyed task is the chat's task, so the
// next run replays with no model call and a FluxNode met there for the first time takes the Flow the task already
// lives under; the goal is the Flow's generation goal; and the chat thread is noted.
import { fluxNodeSpecSchema, type FluxNodeEventAnswer, type FluxNodeRunEvent } from "@fluxiq/contracts/fluxnode";
import { afterEach, describe, expect, it, vi } from "vitest";
import { automationStudioAnswerFirstAttemptStoreOf } from "../../answer-first/attempt-store/index.ts";
import { complete } from "../../answer-first/tests/fake-library.ts";
import { FluxNodeOwnerFlows } from "../owner-flows.ts";
import { findLoans, fluxNodeLane, person } from "./library-lane.ts";

vi.setConfig({ testTimeout: 180_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

const ANA = person("user.ana");
const nothingAsked = (_event: FluxNodeRunEvent): FluxNodeEventAnswer | undefined => undefined;
const chatSpec = (name: string, goal = "List my loans whose title has Atlas in it.") => ({ name, runtime: "library", goal, start: "library://account", scope: { acts: [] }, hasCheck: false, options: { judge: "off" } });

describe("a run in a person's home project", () => {
  it("lives there, notes its thread, is keyed by its words, replays with no model call, and a new name takes the task's Flow", async () => {
    const lane = await fluxNodeLane(cleanups);
    const home = (await lane.service.createProject({ name: "Ana's work", domainId: "library" })).id;
    // The chat's reading of the message declares its processing, sent with the run (`context.processing`), so the model declares nothing.
    const context = { home: { projectId: home }, taskIdentity: "words", conversationId: "conversation.ana-1", processing: { process: { columns: ["title", "due"] } } };
    const first = await lane.run({ spec: chatSpec("chat.atlas-loans"), context }, { caller: ANA, script: [findLoans("Atlas"), complete("Found the loans.")], answers: nothingAsked });
    expect(first.result).toMatchObject({ status: "achieved", path: "explored", projectId: home });
    const flow = await lane.service.getFlow(home, first.result.flowId);
    expect(flow.metadata?.fluxNode).toMatchObject({ name: "chat.atlas-loans" });
    const goals = (await lane.service.getFlowInstructionSet({ projectId: home, flowId: first.result.flowId })).filter((instruction) => instruction.tags?.includes("generation"));
    expect(goals.map((goal) => goal.body)).toEqual(["List my loans whose title has Atlas in it."]);
    const locator = automationStudioAnswerFirstAttemptStoreOf(lane.service, { paths: lane.service.projectPaths, flows: lane.service.flowPaths, projects: lane.service.projects }).locator;
    expect(await locator.conversationOfFlow(home, first.result.flowId)).toBe("conversation.ana-1");

    const again = await lane.run({ name: "chat.atlas-loans", context }, { caller: ANA, answers: nothingAsked });
    expect(again.result).toMatchObject({ status: "achieved", path: "replayed", flowId: first.result.flowId, projectId: home, cost: { calls: 0 } });

    // The Flow made as the chat makes one: it says no FluxNode, and its task memory is under the words key.
    await lane.service.saveFlow({ projectId: home, flow: { ...flow, metadata: { ...(flow.metadata ?? {}), fluxNode: null } } });
    lane.restart();
    const adopted = await lane.run({ spec: chatSpec("chat.atlas-loans-again"), context }, { caller: ANA, answers: nothingAsked });
    expect(adopted.result).toMatchObject({ status: "achieved", path: "replayed", flowId: first.result.flowId, projectId: home, cost: { calls: 0 } });
    expect((await lane.service.getFlow(home, first.result.flowId)).metadata?.fluxNode).toMatchObject({ name: "chat.atlas-loans-again" });
  });

  it("keeps one Flow per name: a new spec under a known name is the same Flow, and a new registry finds it again", async () => {
    const lane = await fluxNodeLane(cleanups);
    const home = (await lane.service.createProject({ name: "Ana's work", domainId: "library" })).id;
    const flows = new FluxNodeOwnerFlows(lane.service, "library", Date.now, home);
    const one = await flows.register(fluxNodeSpecSchema.parse(chatSpec("chat.loans")));
    const two = await flows.register(fluxNodeSpecSchema.parse(chatSpec("chat.loans", "List my loans whose title has Birds in it.")));
    expect(one.registered).toMatchObject({ projectId: home, home: true });
    expect(two.registered.flowId).toBe(one.registered.flowId);
    expect(two.registered.specHash).not.toBe(one.registered.specHash);
    expect(two.previousSpecHash).toBe(one.registered.specHash);
    const again = await new FluxNodeOwnerFlows(lane.service, "library", Date.now, home).find("chat.loans");
    expect(again).toMatchObject({ found: { flowId: one.registered.flowId, specHash: two.registered.specHash, home: true } });
    // The owner project is another project, and its registry knows nothing of the home's names.
    expect(await new FluxNodeOwnerFlows(lane.service, "library", Date.now).find("chat.loans")).toEqual({ missing: "name" });
  });

  it("is refused before anything is made when the home project does not exist, or recordings come without one", async () => {
    const lane = await fluxNodeLane(cleanups);
    const missing = await lane.fluxNodes.start(ANA, { spec: fluxNodeSpecSchema.parse(chatSpec("chat.nowhere")), context: { home: { projectId: "project.nowhere" } } });
    // A person is told the same whether a project does not exist or is not theirs to use (`./homes/tests/run-homes.test.ts`).
    expect(missing).toMatchObject({ ok: false, refusal: { code: "invalid_request", message: "No project you may use has the id given as context.home." } });
    const loose = await lane.fluxNodes.start(ANA, { spec: fluxNodeSpecSchema.parse(chatSpec("chat.loose")), context: { evidence: { recordingIds: ["recording.1"] } } });
    expect(loose).toMatchObject({ ok: false, refusal: { code: "invalid_request" } });
    expect(await lane.fluxNodes.list(ANA, { limit: 5 })).toEqual({ ok: true, value: { runs: [] } });
  });
});
