// The model's stated reason for a call, said only as far as what happened bears
// it out (t378, `../decision-answer/narration.ts`). A call made again is held
// until Core answers it: said as the model said it when it runs, and in Core's
// words when it is refused as a repeat.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ClientGatewayActivity } from "@fluxiq/contracts/client-gateway";
import type { AutomationStudioLlmEvidenceLoopInput } from "../../llm/index.ts";
import { automationStudioActivityDecisionReason } from "../index.ts";
import { automationStudioActivityHub } from "../index.ts";
import { observeAutomationStudioEvidenceLoop } from "../index.ts";
import { runWithAutomationStudioActivity } from "../index.ts";

let seen: ClientGatewayActivity[] = [];
let unsubscribe: () => void = () => undefined;
beforeEach(() => {
  seen = [];
  unsubscribe = automationStudioActivityHub.subscribe((event) => seen.push(event));
});
afterEach(() => unsubscribe());

type Decide = AutomationStudioLlmEvidenceLoopInput["decide"];
type Decision = Awaited<ReturnType<Decide>>;
type Evidence = Parameters<Decide>[0]["evidence"];
type ToolResult = Awaited<ReturnType<AutomationStudioLlmEvidenceLoopInput["executeTool"]>>;

const inScope = <T>(fn: () => Promise<T>) => runWithAutomationStudioActivity({ kind: "build", id: "b1", projectId: "p1" }, fn);
const request = (iteration: number, evidence: Evidence = []) => ({ iteration, tools: [], evidence, decisionSchema: {}, canComplete: true });
const ran = (evidence: Record<string, unknown>) => ({ kind: "llm_evidence_tool_execution", evidence, effectApplied: false });
const repeatCheck = (iteration: number): Evidence[number] => ({ callId: `core.repeat_check.${iteration}`, toolId: "core.repeat_check", value: { ok: false, code: "llm_evidence_loop.repeat_refused", then: { outcome: "failed" } } } as Evidence[number]);
/** Each thought said after a decision, as [title, text]. */
const thoughts = () => seen.filter((event) => event.detail?.kind === "thought" && event.detail.status !== "started").map((event) => [event.detail?.title, event.detail?.text]);

function loopInput(decisions: unknown[], results: unknown[]): AutomationStudioLlmEvidenceLoopInput {
  return {
    tools: [],
    decide: async () => decisions.shift() as Decision,
    executeTool: async () => results.shift() as ToolResult
  };
}

describe("any other call", () => {
  const press = (callId: string) => automationStudioActivityDecisionReason.attach({ kind: "tool_call", callId, toolId: "core.run_node", input: { node: "web.output.dom-click", parameters: { element: { accessibleName: "Next" } } } }, "Pressing Next for the next page.");

  it("is said at once the first time, and when made again is said only once it runs", async () => {
    const observed = observeAutomationStudioEvidenceLoop(loopInput([press("c1"), press("c2")], [ran({ ok: true }), ran({ ok: true })]));
    await inScope(async () => {
      await observed.decide(request(1));
      expect(thoughts()).toHaveLength(1);
      await observed.executeTool({ callId: "c1", toolId: "core.run_node", value: {} });
      await observed.decide(request(2));
      // The same call again: held until Core answers it.
      expect(thoughts()).toHaveLength(1);
      await observed.executeTool({ callId: "c2", toolId: "core.run_node", value: {} });
    });
    expect(thoughts().map(([, text]) => text)).toEqual(["Pressing Next for the next page.", "Pressing Next for the next page."]);
  });

  it("is said as not done again when Core refused it as a repeat", async () => {
    const observed = observeAutomationStudioEvidenceLoop(loopInput([press("c1"), press("c2"), { kind: "complete", result: {} }], [ran({ ok: true })]));
    await inScope(async () => {
      await observed.decide(request(1));
      await observed.executeTool({ callId: "c1", toolId: "core.run_node", value: {} });
      await observed.decide(request(2));
      await observed.decide(request(3, [repeatCheck(2)]));
    });
    expect(thoughts().map(([, text]) => text)).toEqual(["Pressing Next for the next page.", "This is exactly the step it had already tried, so it was not done again."]);
  });
});
