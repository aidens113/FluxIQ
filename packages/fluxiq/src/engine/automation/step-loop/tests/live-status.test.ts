// A run's own waits say what they wait on (t1099): the humanness pause before a step, a site's pace between starts,
// and the wait before a step is tried again. Each is a status-only event, ended after the wait, and none adds a chat row.
import type { AutomationStudioFailureRecord } from "@fluxiq/contracts/runtime";
import type { ClientGatewayActivity } from "@fluxiq/contracts/client-gateway";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AutomationStudioFlowNode } from "../../../../flows/executable/graph/index.ts";
import { automationStudioActivityHub, emitAutomationStudioActivity, runWithAutomationStudioActivity } from "../../../../runtime/automation-activity/index.ts";
import { runWithAutomationStudioRunOverrides } from "../../../../runtime/run-overrides/index.ts";
import { runAutomationStudioGraph, type AutomationStudioGraphExecutionOptions } from "../../index.ts";
import type { AutomationStudioFlowDocument } from "../../tests/fixture-contracts.ts";
import { automationStudioStepRetryWait } from "../retry-wait.ts";

let seen: ClientGatewayActivity[] = [];
let unsubscribe: () => void = () => undefined;
beforeEach(() => {
  seen = [];
  unsubscribe = automationStudioActivityHub.subscribe((event) => seen.push(event));
});
afterEach(() => unsubscribe());

const edge = (sourceNodeId: string, sourcePortId: string, targetNodeId: string, targetPortId = "in") => ({ id: `${sourceNodeId}.${sourcePortId}.${targetNodeId}.${targetPortId}`, sourceNodeId, sourcePortId, targetNodeId, targetPortId });
const act = (metadata?: AutomationStudioFlowNode["metadata"]): AutomationStudioFlowNode => ({ id: "act", definitionId: "builtin.policy.action", parameterValues: { outputId: "output.act" }, ...(metadata ? { metadata } : {}) });
const flow = (nodes: AutomationStudioFlowNode[], edges: AutomationStudioFlowDocument["edges"]): AutomationStudioFlowDocument => ({ schemaVersion: "0.1", flowId: "flow.status", ownerKind: "routine", ownerId: "routine.test", name: "Status", createdAt: 1, updatedAt: 1, nodes, edges });
const single = flow([act()], []);
const twice = flow([
  { id: "start", definitionId: "builtin.control.start" },
  { id: "list", definitionId: "builtin.data.constant", parameterValues: { value: [1, 2] } },
  { id: "each", definitionId: "builtin.control.for-each" },
  act({ paceMs: 1_000 }),
  { id: "end", definitionId: "builtin.control.end" }
], [edge("start", "success", "list"), edge("list", "success", "each"), edge("list", "value", "each", "items"), edge("each", "body", "act"), edge("act", "success", "each"), edge("each", "done", "end")]);

/** A clock that moves only when the run waits, and the waits it was asked for. */
function simulated() {
  const clock = { t: 10_000, waits: [] as number[] };
  const delay: AutomationStudioGraphExecutionOptions["delay"] = async (ms) => {
    clock.waits.push(ms);
    clock.t += ms;
  };
  const options: Partial<AutomationStudioGraphExecutionOptions> = { now: () => clock.t, delay };
  return { clock, options };
}

/** A run inside a unit of work that has already said something, as a build or run has before its first wait. */
async function inUnit<T>(fn: () => Promise<T>): Promise<T> {
  return await runWithAutomationStudioActivity({ kind: "run", id: "r1", projectId: "p1" }, async () => {
    emitAutomationStudioActivity({ phase: "running", label: "Running the Flow" });
    seen.length = 0;
    return await fn();
  });
}

const ok: NonNullable<AutomationStudioGraphExecutionOptions["effectDispatcher"]> = () => ({ status: "success", route: "success", outputs: { ok: true } });
const refusal = (extra: Partial<AutomationStudioFailureRecord>): AutomationStudioFailureRecord => ({ category: "action_failed", code: "test.refused", retryable: true, stage: "execution", effect: "unacted", ...extra });
/** The first `times` calls refused with `failure`, every later one fine. */
const refused = (failure: AutomationStudioFailureRecord, times = 1): NonNullable<AutomationStudioGraphExecutionOptions["effectDispatcher"]> => {
  let calls = 0;
  return () => (++calls <= times ? { status: "failed", route: "failed", outputs: {}, failure } : { status: "success", route: "success", outputs: { ok: true } });
};
const kinds = () => seen.map((event) => event.status?.kind ?? null);

describe("the humanness pause's live status", () => {
  it("says it is pausing like a person with its length, then ends the wait, as a status-only event", async () => {
    const { clock, options } = simulated();
    await inUnit(() => runWithAutomationStudioRunOverrides({ pace: { minStepGapMs: 1_500 } }, () => runAutomationStudioGraph(single, { ...options, effectDispatcher: ok })));
    expect(clock.waits).toEqual([1_500]);
    expect(seen.filter((event) => event.status).map((event) => event.status)).toEqual([{ kind: "humanness", seconds: 2 }]);
    expect(kinds().slice(0, 2)).toEqual(["humanness", null]);
    expect(seen.slice(0, 2).every((event) => event.detail === undefined)).toBe(true);
  });

  it("says nothing of a pause under 400 ms", async () => {
    const { options } = simulated();
    await inUnit(() => runWithAutomationStudioRunOverrides({ pace: { minStepGapMs: 300 } }, () => runAutomationStudioGraph(single, { ...options, effectDispatcher: ok })));
    expect(kinds().filter(Boolean)).toEqual([]);
  });
});

describe("a site's pace's live status", () => {
  it("says it is spacing steps for this service while it holds the next start, then ends the wait", async () => {
    const { clock, options } = simulated();
    await inUnit(() => runAutomationStudioGraph(twice, { ...options, effectDispatcher: ok }));
    expect(clock.waits).toEqual([1_000]);
    const [start, end] = seen.filter((event) => event.detail === undefined);
    expect(start?.status).toEqual({ kind: "site_pace", text: "spacing steps for this service", seconds: 1 });
    expect(end?.status).toBeUndefined();
  });
});

describe("a step retry's live status", () => {
  it.each([
    ["await_recorded_state", "the target was not ready for the step yet"],
    ["clear_interference", "something was blocking the action"]
  ] as const)("explains %s without changing the announced wait", async (rung, reason) => {
    const { clock, options } = simulated();
    await inUnit(() => automationStudioStepRetryWait(options, { waitMs: 1_000, rung, siteAsked: false }));
    expect(clock.waits).toEqual([1_000]);
    expect(seen[0]?.status).toEqual({ kind: "retrying", text: reason, seconds: 1 });
    expect(seen[1]?.status).toBeUndefined();
  });

  it("says it is trying again with the reason when the wait is its own, then ends the wait", async () => {
    const { clock, options } = simulated();
    await inUnit(() => runAutomationStudioGraph(single, { ...options, effectDispatcher: refused(refusal({}), 2) }));
    const waiting = seen.filter((event) => event.status?.kind === "retrying");
    // The first wait is the table's 250 ms, too short to announce; the second is 1 s.
    expect(clock.waits).toEqual([250, 1_000]);
    expect(waiting).toHaveLength(1);
    expect(waiting[0]?.status?.seconds).toBe(1);
    expect(waiting[0]?.status?.text).toEqual(expect.any(String));
    expect(waiting[0]?.detail).toBeUndefined();
    const at = seen.indexOf(waiting[0]!);
    expect(seen[at + 1]?.status).toBeUndefined();
    expect(seen[at + 1]?.detail).toBeUndefined();
  });

  it("says the site asked to slow down, with the wait, when the failure carried a wait", async () => {
    const { clock, options } = simulated();
    await inUnit(() => runAutomationStudioGraph(single, { ...options, effectDispatcher: refused(refusal({ retryAfterMs: 5_000 })) }));
    const waiting = seen.filter((event) => event.status?.kind === "site_pace" && event.status.text === "the service asked FluxIQ to wait");
    expect(clock.waits).toContain(5_000);
    expect(waiting).toHaveLength(1);
    expect(waiting[0]?.status?.seconds).toBe(5);
    const at = seen.indexOf(waiting[0]!);
    expect(seen[at + 1]?.status).toBeUndefined();
  });
});
