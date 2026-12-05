// @fluxiq-test-group real-sql
// Each decision of a FluxNode run's authoring loop must be a byte prefix of the next, up to the end of the last tool result the two share.
//
// A provider's context cache matches a prefix, so a value that varies in front of the evidence strands every byte behind it (the first
// version of this guard measured a run that was served 0 / 1,024 / 14,976 / 15,360 / 1,792 of 15,722 / 59,061 / 173,545 / 174,103 /
// 214,853 input tokens, because the output schema, the routing context and the offered tools sat in front of the evidence). The tools
// and the output schema now sit in front of the window, and the window's entries are written once, where they happened, and never
// changed. So a request is a prefix of the next through every settled entry, except where the offer changed (the tools or the output
// schema), where the miss starts there, once. A new round (a repair, `core.resumed`) is a new conversation, so the prefix holds within
// each round.
//
// It is driven the way production drives it: a FluxNode run on the lending library through the real service and the real DeepSeek adapter
// (`../../deepseek/request-body.ts`), with only the network and the credential store stood in (`./real-provider-lane.ts`). Where this
// differs from the removed build-through-the-service case: a FluxNode run has no draft-and-amend loop of its own to withdraw, so the
// offer changes only as the run's own state moves it; a declared-view case (`observedStateKeys`) belongs to the web domain's binding
// and is held where the view is built (`../../tests/context-window.test.ts`, `../../tests/provider-cache-prefix.test.ts`).
// Compare captured serialized provider request bodies as UTF8, not JS offsets.
import { describe, expect, it, vi } from "vitest";
import type { JsonObject } from "../../../../core/index.ts";
import { READ_LOANS, runNode, toolCall } from "../../../../framework/automation-service/service/answer-first/tests/fake-library.ts";
import { realProviderSpec, runThroughRealProvider } from "./real-provider-lane.ts";

vi.setConfig({ testTimeout: 120_000 });

/** One request as it went out: its two messages, and the user message parsed. */
type Sent = { wire: string; system: string; user: string; payload: SentPayload };
type SentEntry = { callId: string; toolId: string; value: unknown };
type SentPayload = { outputSchema?: unknown; context: { evidenceLoop: { evidence: SentEntry[]; tools?: unknown; flowDraftGuide?: string }; routing?: { situations?: unknown[] } } };

/** The tool id a routing situation is shown under in the window (`../../../route-state/build-routing.ts`). */
const ROUTE_STATE = "core.route_state";

/** The run's inputs by name, written once at the head of the window for the whole attempt (`../../../../framework/automation-service/service/answer-first/attempt/inputs-entry.ts`, t1144). */
const INPUTS = "core.inputs";

/** A tool's result (a domain tool's, or a node the run pressed), a route state, or the run's inputs: entries written once, where they happened, and never changed. The other `core.` entries (the check, the budget, the current view) are restated each call. */
const isToolResult = (entry: SentEntry): boolean => !entry.toolId.startsWith("core.") || entry.toolId === ROUTE_STATE || entry.toolId === "core.run_node" || entry.toolId === INPUTS;

/** Whether `later` opens a new round (a repair, `core.resumed`): a fresh window, never a continuation of `earlier`'s. */
function freshRound(earlier: Sent, later: Sent): boolean {
  const resumed = (request: Sent) => request.payload.context.evidenceLoop.evidence.filter((entry) => entry.toolId === "core.resumed").length;
  return resumed(later) > resumed(earlier) || (resumed(later) > 0 && later.payload.context.evidenceLoop.evidence.length < earlier.payload.context.evidenceLoop.evidence.length);
}

/**
 * Where in the earlier prompt the later one may first differ when the offer changed between them, or undefined when it did not. The
 * output schema is written first and the tools after the head, so a changed schema (which every change of the tools also is) may differ
 * from inside it, past its key; changed tools alone, from their key.
 */
function offerChangeStart(earlier: Sent, later: Sent): number | undefined {
  const at = (key: string) => wireOffset(earlier, earlier.user.indexOf(key) + key.length);
  if (JSON.stringify(earlier.payload.outputSchema) !== JSON.stringify(later.payload.outputSchema)) return at('"outputSchema":');
  if (JSON.stringify(earlier.payload.context.evidenceLoop.tools) !== JSON.stringify(later.payload.context.evidenceLoop.tools)) return at('"tools":');
  return undefined;
}

/** How many entries from the start the two windows share byte for byte, counting only up to the last tool result. */
function sharedToolResults(earlier: readonly SentEntry[], later: readonly SentEntry[]): number {
  let shared = 0;
  for (let index = 0; index < earlier.length && index < later.length; index += 1) {
    if (!isToolResult(earlier[index]!) || JSON.stringify(earlier[index]) !== JSON.stringify(later[index])) break;
    shared = index + 1;
  }
  return shared;
}

/** The offset in the user message just past the first `count` evidence entries (the window's opening bracket when none). */
function endOfEntry(request: Sent, count: number): number {
  const opening = '"evidence":[';
  const start = request.user.indexOf(opening);
  expect(start).toBeGreaterThan(-1);
  const entries = request.payload.context.evidenceLoop.evidence.slice(0, count);
  return start + opening.length + entries.reduce((total, entry, index) => total + JSON.stringify(entry).length + (index ? 1 : 0), 0);
}

function commonPrefixLength(left: string, right: string): number {
  const leftBytes = Buffer.from(left, "utf8");
  const rightBytes = Buffer.from(right, "utf8");
  let index = 0;
  while (index < leftBytes.length && index < rightBytes.length && leftBytes[index] === rightBytes[index]) index += 1;
  return index;
}

/** UTF8 offset in the actual captured wire body, including JSON string escaping. */
function wireOffset(request: Sent, userOffset: number): number {
  expect(userOffset).toBeGreaterThanOrEqual(0);
  const quotedUser = JSON.stringify(request.user);
  const start = request.wire.indexOf(quotedUser);
  expect(start).toBeGreaterThanOrEqual(0);
  const escapedPrefix = JSON.stringify(request.user.slice(0, userOffset)).slice(1, -1);
  return Buffer.byteLength(request.wire.slice(0, start + 1) + escapedPrefix, "utf8");
}

const answer = (content: string): Response => new Response(JSON.stringify({ choices: [{ finish_reason: "stop", message: { content } }], usage: { prompt_tokens: 1_200, completion_tokens: 150, total_tokens: 1_350 } }), { status: 200, headers: { "content-type": "application/json" } });

/** One FluxNode run answering its n-th decision call with `reply(n)`: every decision request it sent, as it went on the wire. */
async function build(reply: (call: number) => JsonObject): Promise<Sent[]> {
  const sent: Sent[] = [];
  const { result } = await runThroughRealProvider(({ body }) => {
    const messages = (JSON.parse(body) as { messages: Array<{ role: string; content: string }> }).messages;
    const system = messages.find((message) => message.role === "system")!.content;
    const user = messages.find((message) => message.role === "user")!.content;
    // The run's one reading of its instruction, made when it starts, is not one of its decisions: it has no window and no tools.
    if ((JSON.parse(user) as { context?: { metadata?: { source?: unknown } } }).context?.metadata?.source === "instructionAuthority") {
      return answer(JSON.stringify({ kind: "evidence_tool_decision", summary: "Read.", decision: { kind: "complete", result: { instructed: [] } } }));
    }
    sent.push({ wire: body, system, user, payload: JSON.parse(user) as SentPayload });
    return answer(JSON.stringify({ kind: "evidence_tool_decision", summary: "Next.", decision: reply(sent.length) }));
  }, realProviderSpec());
  // How the run ends is not this test's subject, but one that never reached its end would have measured a stuck loop.
  expect(result?.status).toBe("achieved");
  return sent;
}

describe("the cached prefix of a FluxNode run's decisions, through the real provider adapter", () => {
  it("makes every request a byte prefix of the next up to the end of the last tool result they share", async () => {
    // Reads of the library's account (each adds a tool result to the window), the declaration of the result's processing the read rows
    // need before a result is accepted, then completion: the offer changes on the way as the run's state moves it. No decision looks at
    // the page first: the window opens with the run's own first look, and a second one would replace it (it is the same tool's answer).
    const sent = await build((call) => {
      if (call <= 3) return runNode(`call.${call}`, READ_LOANS, { page: call }, [], { add: true });
      if (call === 4) return toolCall("declare", "core.set_result_processing", { process: { columns: ["title", "due"] }, why: "The task asks for each loan's title and due date." });
      return { kind: "complete", result: { summary: "Read the account." } };
    });

    expect(sent.length).toBeGreaterThanOrEqual(5);
    // The run's inputs by name open the window, so the model can bind a step to one (t1144).
    expect(sent[0]!.payload.context.evidenceLoop.evidence[0]).toMatchObject({ toolId: INPUTS, value: { inputs: { title: "Atlas" } } });
    // The fixture exercises the property, or it would hold for no reason: the window gains tool results call after call.
    const results = (request: Sent) => request.payload.context.evidenceLoop.evidence.filter(isToolResult).length;
    expect(results(sent.at(-1)!), "the window gains tool results during the run").toBeGreaterThan(results(sent[0]!));
    // The guide to reading the Flow draft is in front of the window from the first decision, before any step is drafted, in the same words
    // on every one (`provider-task/request-messages.ts`, `flowDraftGuide`): its appearing later would be a miss of the whole window.
    const guide = sent[0]!.payload.context.evidenceLoop.flowDraftGuide;
    expect(guide, "the first decision carries the draft's guide").toContain("core.flow_draft");
    for (const request of sent) expect(request.payload.context.evidenceLoop.flowDraftGuide).toBe(guide);
    for (const request of sent) {
      // The schema in front of the task's context, and so of the window, and no routing context behind the window.
      expect(Object.keys(request.payload).slice(0, 4)).toEqual(["taskKind", "promptVersion", "expectedOutput", "outputSchema"]);
      expect(request.payload.context.routing, "no routing context behind the window").toBeUndefined();
    }

    for (let index = 1; index < sent.length; index += 1) {
      const earlier = sent[index - 1]!;
      const later = sent[index]!;
      if (freshRound(earlier, later)) continue;
      const shared = sharedToolResults(earlier.payload.context.evidenceLoop.evidence, later.payload.context.evidenceLoop.evidence);
      // A tool's result never leaves the window, so everything the earlier call was shown of them the later one is shown too, in the same place.
      expect(shared, `call ${index} -> ${index + 1}: tool results kept`).toBe(earlier.payload.context.evidenceLoop.evidence.filter(isToolResult).length);
      const matched = commonPrefixLength(earlier.wire, later.wire);
      const offerChanged = offerChangeStart(earlier, later);
      if (offerChanged !== undefined) {
        // The offer changed (completion or amending offered or withdrawn, the tools withdrawn): the miss starts there, in front of the window, once.
        expect(matched, `call ${index} -> ${index + 1}: the prefix reaches the changed offer`).toBeGreaterThanOrEqual(offerChanged);
        continue;
      }
      const mustMatch = wireOffset(earlier, endOfEntry(earlier, shared));
      const around = (request: Sent) => Buffer.from(request.wire, "utf8").subarray(Math.max(0, matched - 160), matched + 200).toString("utf8");
      expect(matched, `call ${index} -> ${index + 1}: first difference at ${matched}, inside the UTF8 provider request; must match through ${mustMatch}\nearlier: ${around(earlier)}\nlater:   ${around(later)}`).toBeGreaterThanOrEqual(mustMatch);
      // The output schema and the tools are inside it.
      for (const key of ['"outputSchema"', '"tools"']) expect(wireOffset(earlier, earlier.user.indexOf(key)), `call ${index} -> ${index + 1}: ${key} in the prefix`).toBeLessThan(matched);
    }
  });
});
