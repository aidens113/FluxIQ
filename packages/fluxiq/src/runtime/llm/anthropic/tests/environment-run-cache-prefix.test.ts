// @fluxiq-test-group real-sql
// Every decision of an environment's FluxNode run reads, from Anthropic's prompt cache, everything the decision before
// it marked (t1147).
//
// Live runs on 2026-12-04 (`records.owing-list`, `hub.set-two`): the first decision wrote about 16,000 tokens to the
// cache, and the second read none of them and wrote about 17,000 again. The tools render first in Anthropic's cached
// prefix, and the first decision was offered ten tools and the second eleven: `core.show_more`, the environment's one
// tool, carries the run's opening look (`initialObservation`), and the loop withheld a tool with an opening look until
// an action had run (`../../repeat-policy.ts`). Its offer moved with the decision, so the whole cache went with it.
//
// Driven the way production drives it: a FluxNode run on an environment made with `defineEnvironment` (the ticket
// office), through the real FluxNode runner, the real evidence loop and the environment's real evidence runtime, each
// decision's request then built into the exact body the Anthropic adapter sends (`../request.ts`, the function its
// `runTask` sends). The first decision acts (holds a ticket), so a tool the loop held back until something had happened
// would be offered from the second decision on: the case the live runs paid for.
//
// `../../evidence-loop/tests/request-prefix.test.ts` held a prefix too, and did not see this: it drives the DeepSeek
// adapter, which has no tools ahead of the prompt and no cache markers, and it excuses a change of the offered tools
// as "the offer changed", checking only that the prefix reached the change. Here nothing is excused.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { JsonObject } from "../../../../core/index.ts";
import { kioskComplete, shownId } from "../../../../framework/tests/kiosk-fluxnode-lane.ts";
import { desk, readOn, register } from "../../../../framework/environments/tests/ticket-office.ts";
import { officeAction, officeLane, officeSpec } from "../../../../framework/environments/tests/ticket-office-lane.ts";
import type { AutomationStudioLlmTaskRequest } from "../../harness/index.ts";
import { automationStudioAnthropicRequest } from "../request.ts";

vi.setConfig({ testTimeout: 300_000 });
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

const MODEL = "claude-sonnet-5-5";

type Block = { type: string; text: string; cache_control?: unknown };
type Tool = { name: string; description: string; input_schema: unknown; cache_control?: unknown };
type Wire = { model: string; thinking?: unknown; tool_choice?: unknown; tools?: Tool[]; system: Block[]; messages: Array<{ role: string; content: string | Block[] }> };

/**
 * One request as Anthropic's cache reads it: the parts in the order they render (the request's own settings, then the
 * tools, the system blocks and the message blocks), each with whether it carries a cache marker. A marker is not part
 * of what the cache matches, so it is left out of the part's bytes.
 */
type Part = { bytes: string; marked: boolean; where: string };

function partsOf(wire: Wire): Part[] {
  const strip = <Value extends { cache_control?: unknown }>({ cache_control, ...rest }: Value) => ({ bytes: JSON.stringify(rest), marked: cache_control !== undefined });
  return [
    { bytes: JSON.stringify({ model: wire.model, thinking: wire.thinking ?? null, tool_choice: wire.tool_choice ?? null }), marked: false, where: "settings" },
    ...(wire.tools ?? []).map((tool) => ({ ...strip(tool), where: `tool ${tool.name}` })),
    ...wire.system.map((block, index) => ({ ...strip(block), where: `system ${index}` })),
    ...wire.messages.flatMap((message, at) => typeof message.content === "string"
      ? [{ bytes: JSON.stringify({ role: message.role, text: message.content }), marked: false, where: `message ${at}` }]
      : message.content.map((block, index) => ({ ...strip({ role: message.role, ...block }), where: `message ${at} block ${index}` })))
  ];
}

/** Each decision's request exactly as the Anthropic adapter sends it. */
const wireOf = (request: AutomationStudioLlmTaskRequest): Wire => JSON.parse(automationStudioAnthropicRequest(request, MODEL).body) as Wire;

/** The tool ids a decision offered, as its request carries them. */
const offeredOf = (request: AutomationStudioLlmTaskRequest): string[] => (request.context.evidenceLoop?.tools ?? []).map((tool) => tool.toolId);

describe("an environment run's decisions on Anthropic's wire", () => {
  it("send every part up to each cache marker of one decision unchanged at the start of the next, and each tool's words once", async () => {
    const lane = await officeLane(cleanups, {
      screens: { desk: desk("first"), held: desk("first", { held: [0] }) },
      on: [{ action: "hold", from: "desk", target: "r-ticket-0", to: "held" }, readOn("held", register(12, "first")), readOn("desk", register(12, "first"))],
      start: "desk"
    });
    const spec = officeSpec({ name: "office.hold-first", goal: "Hold the first ticket on the desk, then list every ticket of the register with its ticket name, price and seats." });
    const run = await lane.run({ spec }, {
      script: [
        // An act first: what a tool held back until something had happened would be offered from the next decision on.
        (request) => ({ kind: "tool_call", callId: "hold-1", toolId: "core.run_node", input: { node: "office.hold", parameters: { target: shownId(request, "Harbour tour 0") }, consequences: [] } }),
        officeAction("read-1", "read"),
        { kind: "tool_call", callId: "declare", toolId: "core.set_result_processing", input: { process: {}, why: "The task asks for every ticket with its name, price and seats." } } as JsonObject,
        kioskComplete("Held the first ticket and listed every ticket.")
      ]
    });
    expect(run.result).toMatchObject({ status: "achieved" });
    const decisions = run.decisions;
    expect(decisions.length, "the run asked four decisions").toBe(4);

    const wires = decisions.map(wireOf);
    let checked = 0;
    for (let index = 1; index < wires.length; index += 1) {
      const earlier = partsOf(wires[index - 1]!);
      const later = partsOf(wires[index]!);
      const differs = earlier.findIndex((part, at) => later[at]?.bytes !== part.bytes);
      for (const [at, part] of earlier.entries()) {
        if (!part.marked) continue;
        checked += 1;
        expect(differs === -1 || differs > at, `decision ${index} -> ${index + 1}: its marker on ${part.where} covers ${earlier[differs]?.where ?? "nothing"}, which decision ${index + 1} sends otherwise`).toBe(true);
      }
    }
    // The property was exercised: each decision marks the end of its system prompt, its head and a settled entry.
    expect(checked, "markers checked").toBeGreaterThanOrEqual(3 * (wires.length - 1));

    // Which is to say the offer is the run's from its first decision: the environment's own tool among it, never added or taken away.
    const first = offeredOf(decisions[0]!);
    expect(first, "the environment's own tool is offered from the first decision").toContain("core.show_more");
    for (const [index, request] of decisions.entries()) expect(offeredOf(request), `decision ${index + 1}'s tools`).toEqual(first);

    for (const [index, wire] of wires.entries()) {
      // Every offered tool's own words go once: in the user message, never again in the tool that stands for it.
      // The user message is JSON text, so a description is in it as a JSON string; the tools and the system prompt hold it as it is.
      const user = wire.messages.map((message) => typeof message.content === "string" ? message.content : message.content.map((block) => block.text).join("")).join("");
      const plain = [...(wire.tools ?? []).map((tool) => tool.description), ...wire.system.map((block) => block.text)].join("\n");
      const times = (text: string, words: string) => text.split(words).length - 1;
      for (const tool of decisions[index]!.context.evidenceLoop!.tools) {
        const sent = times(user, JSON.stringify(tool.description).slice(1, -1)) + times(plain, tool.description);
        expect(sent, `decision ${index + 1}: ${tool.toolId}'s description is sent once`).toBe(1);
      }
    }
  });
});
