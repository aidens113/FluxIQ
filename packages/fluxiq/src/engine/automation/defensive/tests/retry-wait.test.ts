import { describe, expect, it } from "vitest";
import { runWithAutomationStudioRunOverrides } from "../../../../runtime/run-overrides/index.ts";
import { AUTOMATION_STUDIO_DEFAULT_NODE_RETRY_POLICY } from "../../retry-policy.ts";
import { AUTOMATION_STUDIO_MAX_NODE_RETRY_WAIT_MS, AUTOMATION_STUDIO_MAX_RETRY_WAIT_MS, automationStudioBoundedRetryWaitMs, automationStudioDefenceLedger, automationStudioNodeRetryWaitAllowanceMs, automationStudioRunRetryWaitAllowanceMs } from "../index.ts";

describe("the wait before another attempt is bounded for one wait, stops growing past one node's allowance, and is held to the run's only where it says so", () => {
  it("takes the longer of the backoff table and the delay the source asked for", () => {
    expect(automationStudioBoundedRetryWaitMs({ backoffMs: 250, hintedWaitMs: 2_000, nodeWaitedMs: 0, runWaitedMs: 0 })).toEqual({ waitMs: 2_000, bounded: false });
    expect(automationStudioBoundedRetryWaitMs({ backoffMs: 5_000, hintedWaitMs: 1_000, nodeWaitedMs: 0, runWaitedMs: 0 })).toEqual({ waitMs: 5_000, bounded: false });
  });

  it("holds one wait to the per-attempt bound", () => {
    expect(automationStudioBoundedRetryWaitMs({ backoffMs: 600_000, nodeWaitedMs: 0, runWaitedMs: 0 })).toEqual({ waitMs: AUTOMATION_STUDIO_MAX_RETRY_WAIT_MS, bounded: true });
  });

  it("t1131 finding 8: repeats the last wait, and never none, once a node's allowance is spent", () => {
    const spent = AUTOMATION_STUDIO_MAX_NODE_RETRY_WAIT_MS - 1_000;

    expect(automationStudioBoundedRetryWaitMs({ backoffMs: 30_000, nodeWaitedMs: spent, runWaitedMs: spent, lastWaitMs: 4_000 })).toEqual({ waitMs: 4_000, bounded: true });
    expect(automationStudioBoundedRetryWaitMs({ backoffMs: 30_000, nodeWaitedMs: spent, runWaitedMs: spent, lastWaitMs: 200 })).toEqual({ waitMs: 1_000, bounded: true });
    expect(automationStudioBoundedRetryWaitMs({ backoffMs: 30_000, nodeWaitedMs: AUTOMATION_STUDIO_MAX_NODE_RETRY_WAIT_MS, runWaitedMs: 0, lastWaitMs: 4_000 })).toEqual({ waitMs: 4_000, bounded: true });
    expect(automationStudioBoundedRetryWaitMs({ backoffMs: 2_000, nodeWaitedMs: AUTOMATION_STUDIO_MAX_NODE_RETRY_WAIT_MS, runWaitedMs: 0, lastWaitMs: 4_000 })).toEqual({ waitMs: 2_000, bounded: false });
  });

  it("t1131 finding 8: sizes a node's allowance by its own policy's attempts", () => {
    const spent = AUTOMATION_STUDIO_MAX_NODE_RETRY_WAIT_MS;
    expect(automationStudioBoundedRetryWaitMs({ backoffMs: 30_000, nodeWaitedMs: spent, runWaitedMs: spent, lastWaitMs: 250, maxAttempts: 4 })).toEqual({ waitMs: 250, bounded: true });
    expect(automationStudioBoundedRetryWaitMs({ backoffMs: 30_000, nodeWaitedMs: spent, runWaitedMs: spent, lastWaitMs: 250, maxAttempts: 40 })).toEqual({ waitMs: 30_000, bounded: false });
  });

  it("t1131 finding 8: shares a node's own stated allowance over the retries it has left", () => {
    runWithAutomationStudioRunOverrides({ retryWaits: { perNodeMs: 9_000 } }, () => {
      expect(automationStudioBoundedRetryWaitMs({ backoffMs: 30_000, nodeWaitedMs: 0, runWaitedMs: 0, maxAttempts: 4, attemptsMade: 1 })).toEqual({ waitMs: 3_000, bounded: true });
      expect(automationStudioBoundedRetryWaitMs({ backoffMs: 30_000, nodeWaitedMs: 6_000, runWaitedMs: 0, maxAttempts: 4, attemptsMade: 3 })).toEqual({ waitMs: 3_000, bounded: true });
      expect(automationStudioBoundedRetryWaitMs({ backoffMs: 1_000, nodeWaitedMs: 0, runWaitedMs: 0, maxAttempts: 4, attemptsMade: 1 })).toEqual({ waitMs: 1_000, bounded: false });
    });
  });

  it("holds no run to a clock of Core's own: a wait is whole however long the run has waited (t1131)", () => {
    expect(automationStudioRunRetryWaitAllowanceMs()).toBeUndefined();
    // Far past the five minutes the run was once allowed.
    expect(automationStudioBoundedRetryWaitMs({ backoffMs: 10_000, nodeWaitedMs: 0, runWaitedMs: 3_600_000 })).toEqual({ waitMs: 10_000, bounded: false });
  });

  it("shortens the waits of a run that states its own allowance", () => {
    runWithAutomationStudioRunOverrides({ retryWaits: { perRunMs: 7_000 } }, () => {
      expect(automationStudioBoundedRetryWaitMs({ backoffMs: 10_000, nodeWaitedMs: 0, runWaitedMs: 6_750 })).toEqual({ waitMs: 250, bounded: true });
      expect(automationStudioBoundedRetryWaitMs({ backoffMs: 10_000, nodeWaitedMs: 0, runWaitedMs: 7_000, lastWaitMs: 250 })).toEqual({ waitMs: 250, bounded: true });
    });
  });

  it("states the longest waits rather than leaving them to be discovered", () => {
    // One wait never exceeds 30 s, and the waits at one arrival at one node stop
    // growing past 60 s. Neither ends anything, and no attempt is made without a wait.
    expect(AUTOMATION_STUDIO_MAX_RETRY_WAIT_MS).toBe(30_000);
    expect(AUTOMATION_STUDIO_MAX_NODE_RETRY_WAIT_MS).toBe(60_000);
  });

  it("treats a nonsense figure as no waiting spent rather than as a licence", () => {
    expect(automationStudioBoundedRetryWaitMs({ backoffMs: Number.NaN, nodeWaitedMs: Number.NaN, runWaitedMs: -5 }).waitMs).toBe(0);
  });
});

describe("the run keeps a ledger of what it survived", () => {
  const fault = { category: "timeout" as const, code: "executor.fault.status.503", source: "thrown_error" as const, effect: "unacted" as const, reason: "503" };

  it("has nothing to report on a run that met no fault", () => {
    expect(automationStudioDefenceLedger().summary()).toBeUndefined();
  });

  it("keeps every fault the run met, past the 200 it once kept in full", () => {
    const ledger = automationStudioDefenceLedger();
    for (let index = 0; index < 250; index += 1) ledger.record({ nodeId: `act.${index}`, attemptId: `act.${index}.attempt.1`, attemptNumber: 1, outcome: "continued", waitedMs: 0, ...fault });
    expect(ledger.summary()?.faultCount).toBe(250);
    expect(ledger.summary()?.entries).toHaveLength(250);
    expect(ledger.summary()?.entries.at(-1)?.nodeId).toBe("act.249");
  });

  it("counts absorbed and refused faults apart, and totals the waiting", () => {
    const ledger = automationStudioDefenceLedger();
    ledger.record({ nodeId: "act", attemptId: "act.attempt.1", attemptNumber: 1, outcome: "retried", waitedMs: 250, ...fault });
    ledger.record({ nodeId: "act", attemptId: "act.attempt.2", attemptNumber: 2, outcome: "retried", waitedMs: 1_000, ...fault });
    ledger.record({ nodeId: "act", attemptId: "act.attempt.3", attemptNumber: 3, outcome: "stopped", waitedMs: 0, ...fault });

    expect(ledger.summary()).toMatchObject({ absorbedCount: 2, refusedCount: 1, faultCount: 3, waitedMs: 1_250 });
    expect(ledger.summary()).not.toHaveProperty("waitBudgetMs");
    expect(ledger.summary()?.entries).toHaveLength(3);
    expect(ledger.runWaitedMs()).toBe(1_250);
    expect(ledger.nodeWaitedMs("act")).toBe(1_250);
  });

  it("reports the run's own wait budget where the frame states one, and none otherwise", () => {
    const summaryIn = (frame: Parameters<typeof runWithAutomationStudioRunOverrides>[0]) => runWithAutomationStudioRunOverrides(frame, () => {
      const ledger = automationStudioDefenceLedger();
      ledger.record({ nodeId: "act", attemptId: "act.attempt.1", attemptNumber: 1, outcome: "retried", waitedMs: 250, ...fault });
      return ledger.summary();
    });

    expect(summaryIn({ nodeAttempts: 7 })).not.toHaveProperty("waitBudgetMs");
    expect(summaryIn({ nodeAttempts: 7, retryWaits: { perRunMs: 42_000 } })?.waitBudgetMs).toBe(42_000);
    expect(summaryIn({})).not.toHaveProperty("waitBudgetMs");
  });

  it("gives a fresh arrival at a node a fresh waiting allowance, and never resets the run's", () => {
    const ledger = automationStudioDefenceLedger();
    ledger.record({ nodeId: "act", attemptId: "act.attempt.1", attemptNumber: 1, outcome: "retried", waitedMs: 5_000, ...fault });
    ledger.leaveNode();

    expect(ledger.nodeWaitedMs("act")).toBe(0);
    expect(ledger.runWaitedMs()).toBe(5_000);
  });

  it("t1131 finding 8: says the last wait the run took, which a fault that waited for nothing leaves", () => {
    const ledger = automationStudioDefenceLedger();
    expect(ledger.lastWaitMs()).toBe(0);
    ledger.record({ nodeId: "act", attemptId: "act.attempt.1", attemptNumber: 1, outcome: "retried", waitedMs: 250, ...fault });
    ledger.record({ nodeId: "act", attemptId: "act.attempt.2", attemptNumber: 2, outcome: "stopped", waitedMs: 0, ...fault });
    expect(ledger.lastWaitMs()).toBe(250);
  });

  it("names the nodes the Flow was allowed to walk past", () => {
    const ledger = automationStudioDefenceLedger();
    ledger.record({ nodeId: "banner", attemptId: "banner.attempt.1", attemptNumber: 1, outcome: "continued", waitedMs: 0, ...fault });
    ledger.continuePast("banner");
    ledger.continuePast("banner");

    expect(ledger.summary()?.continuedPastNodeIds).toEqual(["banner"]);
  });
});

describe("the per-node waiting allowance follows the run's attempts (W3, t899)", () => {
  const allowances = () => ({ node: automationStudioNodeRetryWaitAllowanceMs(), run: automationStudioRunRetryWaitAllowanceMs() });
  const sized = { node: AUTOMATION_STUDIO_MAX_NODE_RETRY_WAIT_MS, run: undefined };
  const defaultAttempts = AUTOMATION_STUDIO_DEFAULT_NODE_RETRY_POLICY.maxAttempts;

  it("is the stated bound, and no run figure, with no frame, with a frame at the default attempts, and below it", () => {
    expect(allowances()).toEqual(sized);
    expect(runWithAutomationStudioRunOverrides({}, allowances)).toEqual(sized);
    expect(runWithAutomationStudioRunOverrides({ nodeAttempts: defaultAttempts }, allowances)).toEqual(sized);
    expect(runWithAutomationStudioRunOverrides({ nodeAttempts: 2 }, allowances)).toEqual(sized);
  });

  it("scales with the retries past the default's, which it was sized for", () => {
    // Three more retries than the default's three double it.
    expect(runWithAutomationStudioRunOverrides({ nodeAttempts: defaultAttempts + 3 }, allowances)).toEqual({ node: sized.node * 2, run: undefined });
    expect(runWithAutomationStudioRunOverrides({ nodeAttempts: 101 }, allowances)).toEqual({ node: 60_000 * 100 / 3, run: undefined });
  });

  it("is the run's own figures when it gives them, each on its own", () => {
    expect(runWithAutomationStudioRunOverrides({ nodeAttempts: 10, retryWaits: { perNodeMs: 5_000, perRunMs: 7_000 } }, allowances)).toEqual({ node: 5_000, run: 7_000 });
    expect(runWithAutomationStudioRunOverrides({ nodeAttempts: 10, retryWaits: { perRunMs: 7_000 } }, allowances)).toEqual({ node: 180_000, run: 7_000 });
  });

  it("is what every wait reads", () => {
    runWithAutomationStudioRunOverrides({ nodeAttempts: 10 }, () => {
      expect(automationStudioBoundedRetryWaitMs({ backoffMs: 30_000, nodeWaitedMs: 170_000, runWaitedMs: 170_000 })).toEqual({ waitMs: 10_000, bounded: true });
    });
    runWithAutomationStudioRunOverrides({ nodeAttempts: 10, retryWaits: { perNodeMs: 0 } }, () => {
      expect(automationStudioBoundedRetryWaitMs({ backoffMs: 250, nodeWaitedMs: 0, runWaitedMs: 0 })).toEqual({ waitMs: 0, bounded: true });
    });
  });

  it("still holds one wait to the per-attempt bound", () => {
    runWithAutomationStudioRunOverrides({ nodeAttempts: 50 }, () => {
      expect(automationStudioBoundedRetryWaitMs({ backoffMs: 600_000, nodeWaitedMs: 0, runWaitedMs: 0 }).waitMs).toBe(AUTOMATION_STUDIO_MAX_RETRY_WAIT_MS);
    });
  });
});
