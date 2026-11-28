import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ClientGatewayActivity } from "@fluxiq/contracts/client-gateway";
import type { AutomationStudioLlmEvidenceLoopInput } from "../../llm/index.ts";
import { automationStudioActivityHub, automationStudioWhileThinking, observeAutomationStudioEvidenceLoop, runWithAutomationStudioActivity } from "../index.ts";

// What a person is told a delay waits on (t1099): the status rides on the row that starts the wait, and the next event ends it.
let seen: ClientGatewayActivity[] = [];
let unsubscribe: () => void = () => undefined;
beforeEach(() => {
  seen = [];
  unsubscribe = automationStudioActivityHub.subscribe((event) => seen.push(event));
});
afterEach(() => unsubscribe());

const inScope = <T>(fn: () => Promise<T>) => runWithAutomationStudioActivity({ kind: "build", id: "b1", projectId: "p1" }, fn);
const request = { iteration: 1, tools: [], evidence: [], decisionSchema: {}, canComplete: true };
const input = (overrides: Partial<AutomationStudioLlmEvidenceLoopInput>): AutomationStudioLlmEvidenceLoopInput => ({
  tools: [], decide: async () => ({ kind: "complete" }), executeTool: async () => ({ kind: "llm_evidence_tool_execution", evidence: {}, effectApplied: false, resultCode: "tool.ok" }), ...overrides
});

describe("the decision's live status", () => {
  it("says it is thinking about the next step on the row that starts the decision, and the row after it ends it", async () => {
    const observed = observeAutomationStudioEvidenceLoop(input({}));
    await inScope(async () => {
      await observed.decide(request);
      await observed.executeTool({ callId: "c1", toolId: "domain.inspect", value: {} });
    });
    expect(seen[0]).toMatchObject({ label: "Deciding the next step", status: { kind: "thinking", role: "next_step" } });
    // Every event after the start carries no status: the wait is over.
    expect(seen.length).toBeGreaterThan(1);
    expect(seen.slice(1).every((event) => event.status === undefined)).toBe(true);
  });

  it("ends a decision that threw with the row that says so", async () => {
    const observed = observeAutomationStudioEvidenceLoop(input({ decide: async () => { throw new Error("down"); } }));
    await inScope(() => observed.decide(request).catch(() => undefined));
    expect(seen.map((event) => event.status?.role ?? null)).toEqual(["next_step", null]);
  });
});

describe("the completion check's live status", () => {
  it("says it is checking the proposed Flow, and the verdict note ends it", async () => {
    const observed = observeAutomationStudioEvidenceLoop(input({ checkCompletion: async () => ({ ok: true }) }));
    await inScope(async () => observed.checkCompletion!({}, { steps: [] }));
    expect(seen[0]).toMatchObject({ label: "Checking the proposed Flow", status: { kind: "thinking", role: "plan_check" } });
    expect(seen.map((event) => event.status?.role ?? null)).toEqual(["plan_check", null]);
  });
});

describe("automationStudioWhileThinking", () => {
  it("announces a status-only wait before the call and ends it after, with no chat row", async () => {
    const during = async () => {
      seen.push({ label: "during" } as ClientGatewayActivity);
      return 7;
    };
    const result = await inScope(() => automationStudioWhileThinking({ role: "diagnosis", label: "Working", phase: "repairing" }, during));
    expect(result).toBe(7);
    expect(seen.map((event) => [event.label, event.status?.kind ?? null, event.detail === undefined])).toEqual([["Working", "thinking", true], ["during", null, true], ["Working", null, true]]);
  });

  it("ends the wait when the call throws", async () => {
    await inScope(() => automationStudioWhileThinking({ role: "repair", label: "Fixing", phase: "repairing" }, async () => { throw new Error("x"); }).catch(() => undefined));
    expect(seen.map((event) => event.status?.role ?? null)).toEqual(["repair", null]);
  });
});
