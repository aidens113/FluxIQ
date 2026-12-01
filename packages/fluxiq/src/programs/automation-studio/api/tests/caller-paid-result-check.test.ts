// @fluxiq-test-group real-sql
// Whose key pays for the chat's work (MVP item 23, t1114 I-2, I-5). The chat's Run used to reach the project run
// path, which judged a run's result with the caller's key and needed `resultCheckCallerPays` to keep that key to the
// checks that judge a repair. The chat's work is now a FluxNode run started as the person who asked, so every model
// call the run makes is paid by that person, through the session they asked from, and nobody else's run is theirs to
// see. A replay of a saved Flow that still does the job makes no model call at all, so it costs them nothing.
//
// Every hop is real but the model and the site: the lending library with a scripted model
// (`runtime/conversations/fluxnodes/tests/chat-world.ts`), whose host records whose key each model resolution was
// made for.

import { afterEach, describe, expect, it, vi } from "vitest";
import { GlobalProgramApiRegistry, type ProgramApiActor } from "../../../_shared/api.ts";
import { complete } from "../../../../framework/automation-service/service/answer-first/tests/fake-library.ts";
import { findLoans } from "../../../../framework/automation-service/service/fluxnode/tests/library-lane.ts";
import { automationStudioConversationCommandWork, automationStudioConversationFluxNodeCaller } from "../../../../runtime/conversations/index.ts";
import { chatWorld } from "../../../../runtime/conversations/fluxnodes/tests/chat-world.ts";
import { registerAutomationStudioApi } from "../handlers/index.ts";

vi.setConfig({ testTimeout: 600_000, hookTimeout: 600_000 });

const WORDS = "List my loans whose title has Atlas in it.";
const PAIRED: ProgramApiActor = { sessionId: "client-gateway:gw-ana", userId: "user.ana", roleId: "operator", permissions: ["programs.read", "programs.write", "runtime.control", "flows.write"], channel: "paired-client" };
const PANEL: ProgramApiActor = { sessionId: "panel.session.ana", userId: "user.ana", roleId: "owner", permissions: ["programs.read", "programs.write", "runtime.control", "flows.write"], channel: "panel" };

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  await automationStudioConversationCommandWork.idle();
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

async function world(actor: ProgramApiActor) {
  return await chatWorld(cleanups, {
    actor,
    registryOf: (service) => {
      const registry = new GlobalProgramApiRegistry();
      registerAutomationStudioApi(registry, service);
      return registry;
    }
  });
}

/** Every model resolution made since `from`, and that each was for this person's own session. */
function paidBy(payers: readonly unknown[], from: number, actor: ProgramApiActor): void {
  const since = payers.slice(from);
  for (const payer of since) expect(payer).toMatchObject({ actorUserId: actor.userId, actorSessionId: actor.sessionId });
}

describe("whose key pays for the chat's work", () => {
  it.each([["a paired extension", PAIRED], ["the panel", PANEL]] as const)("the person who asked from %s pays for every model call their run makes", async (_where, actor) => {
    const lane = await world(actor);
    const from = lane.payers.length;
    const model = lane.arm({ script: [findLoans("Atlas"), complete("Found the loans.")] });
    const execution = await lane.say("flow.createHere", {}, WORDS);
    const result = await lane.ended(automationStudioConversationFluxNodeCaller(actor, actor === PAIRED), execution.run!.runId);
    expect(result).toMatchObject({ status: "achieved", path: "explored" });
    expect(model.asked().length).toBeGreaterThan(0);
    expect(lane.payers.length).toBeGreaterThan(from);
    paidBy(lane.payers, from, actor);
  });

  it("a replay of the proven Flow makes no model call, so it costs the person nothing", async () => {
    const lane = await world(PAIRED);
    const ana = automationStudioConversationFluxNodeCaller(PAIRED, true);
    lane.arm({ script: [findLoans("Atlas"), complete("Found the loans.")] });
    const first = await lane.say("flow.createHere", {}, WORDS);
    const { flowId } = await lane.ended(ana, first.run!.runId);
    // The first replay is the Flow's one judged whole run (`answer-first/completion/replay-stands.ts`), paid by the person too.
    const proving = lane.payers.length;
    lane.arm();
    const proved = await lane.say("run.execute", { flowId }, "Run it");
    await lane.ended(ana, proved.run!.runId);
    paidBy(lane.payers, proving, PAIRED);
    const from = lane.payers.length;
    const model = lane.arm();
    const again = await lane.say("run.execute", { flowId }, "Run it again");
    expect(await lane.ended(ana, again.run!.runId)).toMatchObject({ status: "achieved", path: "replayed", cost: { calls: 0, usd: 0 } });
    expect(model.asked()).toEqual([]);
    paidBy(lane.payers, from, PAIRED);
  });

  it("another person can neither see nor pay for the run", async () => {
    const lane = await world(PAIRED);
    lane.arm({ script: [findLoans("Atlas"), complete("Found the loans.")] });
    const execution = await lane.say("flow.createHere", {}, WORDS);
    const ben = automationStudioConversationFluxNodeCaller({ userId: "user.ben", sessionId: "panel.session.ben" }, false);
    expect(await lane.fluxNodes.get(ben, execution.run!.runId)).toMatchObject({ ok: false, refusal: { code: "unknown_run" } });
    expect(lane.payers.some((payer) => (payer as { actorUserId?: unknown } | undefined)?.actorUserId === "user.ben")).toBe(false);
  });
});
