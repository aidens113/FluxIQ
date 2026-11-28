import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ClientGatewayActivity } from "@fluxiq/contracts/client-gateway";
import { automationStudioActivityDecisionReason, automationStudioActivityHub, emitAutomationStudioActivityThought, observeAutomationStudioEvidenceLoop, runWithAutomationStudioActivity } from "../index.ts";

let seen: ClientGatewayActivity[] = [];
let unsubscribe: () => void = () => undefined;
beforeEach(() => {
  seen = [];
  unsubscribe = automationStudioActivityHub.subscribe((event) => seen.push(event));
});
afterEach(() => unsubscribe());
const inScope = <T>(fn: () => T): T => runWithAutomationStudioActivity({ kind: "run", id: "run.one", projectId: "project.one" }, fn);

describe("human model narration", () => {
  it("says one batch summary without modifying or executing its pending actions", async () => {
    const batch = { kind: "action_batch" as const, actions: [{ kind: "tool_call" as const, callId: "call.one", toolId: "synthetic.action", input: { text: "User value — preserved" } }] };
    const original = structuredClone(batch);
    const decide = vi.fn(async () => automationStudioActivityDecisionReason.attach(batch, "I will check both choices — the first result was incomplete."));
    const executeTool = vi.fn(async () => ({}));
    const observed = observeAutomationStudioEvidenceLoop({ tools: [], decide, executeTool });
    const returned = await inScope(() => observed.decide({ iteration: 1, tools: [], evidence: [], decisionSchema: {}, canComplete: false }));
    expect(returned).toBe(batch);
    expect(batch).toEqual(original);
    expect(decide).toHaveBeenCalledTimes(1);
    expect(executeTool).not.toHaveBeenCalled();
    const messages = seen.filter((event) => event.detail?.kind === "thought" && event.detail.text !== undefined);
    expect(messages).toHaveLength(1);
    expect(messages[0]?.detail?.text).toBe("I will check both choices, the first result was incomplete.");
    expect(JSON.stringify(batch)).not.toContain("summary");
  });

  it("uses the same screen for judge and repair messages", () => {
    for (const phase of ["verifying", "repairing"] as const) {
      inScope(() => emitAutomationStudioActivityThought({ phase, title: "Checking the result", text: "The result needs one correction — I will try that next." }));
    }
    expect(seen.map((event) => event.detail?.text)).toEqual(Array(2).fill("The result needs one correction, I will try that next."));
    expect(seen.map((event) => event.phase)).toEqual(["verifying", "repairing"]);
  });

  it("keeps no-model execution deterministic and its failed state intact", async () => {
    const decide = vi.fn(async () => ({ kind: "complete" as const, result: {} }));
    const executeTool = vi.fn(async () => { throw new Error("synthetic execution failure"); });
    const observed = observeAutomationStudioEvidenceLoop({ tools: [], decide, executeTool });
    await expect(inScope(() => observed.executeTool({ callId: "call.one", toolId: "synthetic.action", value: {} }))).rejects.toThrow("synthetic execution failure");
    expect(decide).not.toHaveBeenCalled();
    expect(executeTool).toHaveBeenCalledTimes(1);
    expect(seen.at(-1)?.detail?.status).toBe("failed");
    expect(seen.some((event) => event.detail?.kind === "thought")).toBe(false);
  });
});
