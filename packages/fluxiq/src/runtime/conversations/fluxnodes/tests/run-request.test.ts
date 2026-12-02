// The FluxNode run a chat turn becomes (t1114 I-5), provider-free: the exact request, the name its words give,
// who it is for, and how a name the project does not hold yet falls back to registering the spec.

import { describe, expect, it } from "vitest";
import { automationStudioAnswerFirstTaskKey } from "../../../../framework/automation-service/service/answer-first/task-key/index.ts";
import { automationStudioConversationPairedClientId } from "../../commands/index.ts";
import { automationStudioConversationBoundFluxNodes } from "../bound.ts";
import { automationStudioConversationFluxNodeCaller } from "../caller.ts";
import { automationStudioConversationFluxNodeName } from "../name.ts";
import { automationStudioConversationFluxNodeSpecRequest } from "../run-request.ts";
import { automationStudioConversationStartRun } from "../start-run.ts";
import { fakeFluxNodes } from "./fake-fluxnodes.ts";

const PAGE = "https://library.example/account?tab=loans";
const WORDS = "List my loans {due soon}";
const SOURCE = { projectId: "project.home", runtime: "kiosk", conversationId: "conversation.1", clientSessionId: "session.7", attachedRecordingId: "recording.1", interpretationCostUsd: 0.002, interpretationCalls: 1, taskActs: ["modify_existing", "send_or_publish", "read_only"], taskProcessing: { process: { keep: "due" } }, humanness: 40 };

describe("a chat task's FluxNode run request", () => {
  it("is the task's own spec, its words verbatim, from the page, with the turn's context", () => {
    const made = automationStudioConversationFluxNodeSpecRequest(SOURCE, { words: WORDS, startLocation: PAGE }, "chat.turn.1");
    const name = `chat.${automationStudioAnswerFirstTaskKey({ instructionText: WORDS, startLocation: PAGE }).slice("task.".length)}`;
    expect(made).toEqual({
      name,
      request: {
        spec: { name, runtime: "kiosk", goal: "List my loans {{due soon}}", start: PAGE, scope: { acts: ["change", "send"] }, hasCheck: false },
        context: { home: { projectId: "project.home" }, conversationId: "conversation.1", confirmActs: "at_start", taskIdentity: "words", evidence: { recordingIds: ["recording.1"] }, processing: { process: { keep: "due" } }, interpretationSpend: { usd: 0.002, calls: 1 }, humanness: 40, clientSessionId: "session.7" },
        idempotencyKey: "chat.turn.1"
      }
    });
  });

  it("names the same FluxNode for the same words on the same site, however they are cased or ended", () => {
    expect(automationStudioConversationFluxNodeName.ofWords("List my loans.", "https://library.example/a")).toBe(automationStudioConversationFluxNodeName.ofWords("list my  loans", "https://library.example/b?x=1"));
    expect(automationStudioConversationFluxNodeName.ofWords("List my loans", "https://library.example/")).not.toBe(automationStudioConversationFluxNodeName.ofWords("List my loans", "https://other.example/"));
    expect(automationStudioConversationFluxNodeName.ofTask(`task.${"a".repeat(40)}`)).toBe(`chat.${"a".repeat(40)}`);
    expect(automationStudioConversationFluxNodeName.ofTask("task.x", `fluxnode:market.cheapest:${"b".repeat(64)}:pinned`)).toBe("market.cheapest");
  });

  it("says plainly when there is nothing to start on, a start the contract refuses, or no runtime, and makes no request", () => {
    expect(automationStudioConversationFluxNodeSpecRequest(SOURCE, { words: WORDS, startLocation: null }, "k")).toEqual({ problem: expect.stringMatching(/^nothing was open to start from/u) });
    // Only a web runtime's start must be an address, and that is the contract's rule, never this one's: another environment's start is opaque.
    expect(automationStudioConversationFluxNodeSpecRequest({ ...SOURCE, runtime: "web" }, { words: WORDS, startLocation: "file:///c:/x.html" }, "k")).toEqual({ problem: expect.stringMatching(/^what you asked could not be made into a run: /u) });
    expect(automationStudioConversationFluxNodeSpecRequest(SOURCE, { words: WORDS, startLocation: "screen://home" }, "k")).toMatchObject({ request: { spec: { runtime: "kiosk", start: "screen://home" } } });
    const { runtime: _none, ...noRuntime } = SOURCE;
    expect(automationStudioConversationFluxNodeSpecRequest(noRuntime, { words: WORDS, startLocation: PAGE }, "k")).toEqual({ problem: expect.stringMatching(/does not say what it runs on/u) });
  });

  it("runs as the person whose turn asked, by the session the request came with", () => {
    expect(automationStudioConversationFluxNodeCaller({ userId: "user.1", sessionId: "client-gateway:s" }, true)).toEqual({ principal: "person", policy: "FluxNodeRunner", via: "paired_client", actorUserId: "user.1", actorSessionId: "client-gateway:s" });
    expect(automationStudioConversationFluxNodeCaller({ userId: "user.1", sessionId: "panel.s" }, false)).toMatchObject({ via: "panel_session", actorSessionId: "panel.s" });
    expect(automationStudioConversationPairedClientId("client-gateway:s")).toBe("s");
    expect(automationStudioConversationPairedClientId("panel.s")).toBeUndefined();
  });

  it("refuses every call in words when no FluxNode service is bound", async () => {
    const unbound = automationStudioConversationBoundFluxNodes(null, automationStudioConversationFluxNodeCaller({ userId: "u", sessionId: "s" }, false));
    await expect(automationStudioConversationStartRun(unbound, SOURCE, { words: WORDS, startLocation: PAGE }, "k")).resolves.toEqual({ problem: expect.stringMatching(/no FluxNode service/u) });
  });
});

describe("starting a chat task's run", () => {
  const caller = automationStudioConversationFluxNodeCaller({ userId: "user.1", sessionId: "panel.s" }, false);

  it("starts a registered FluxNode by its name, with the turn's context and no spec", async () => {
    const name = automationStudioConversationFluxNodeName.ofWords(WORDS, PAGE);
    const fake = fakeFluxNodes({ registered: [name] });
    const started = await automationStudioConversationStartRun(automationStudioConversationBoundFluxNodes(fake, caller), SOURCE, { name, words: WORDS, startLocation: PAGE }, "k");
    expect(started).toEqual({ run: { runId: "fnr-1", name } });
    expect(fake.started).toEqual([{ caller, request: { name, context: expect.objectContaining({ home: { projectId: "project.home" }, taskIdentity: "words" }), idempotencyKey: "k" } }]);
  });

  it("registers the spec when the project does not hold the name yet", async () => {
    const name = automationStudioConversationFluxNodeName.ofWords(WORDS, PAGE);
    const fake = fakeFluxNodes();
    await automationStudioConversationStartRun(automationStudioConversationBoundFluxNodes(fake, caller), SOURCE, { name, words: WORDS, startLocation: PAGE }, "k");
    expect(fake.started).toHaveLength(1);
    expect(fake.started[0]!.request.spec?.name).toBe(name);
    expect(fake.registered.has(name)).toBe(true);
  });
});
