import { describe, expect, it } from "vitest";
import type { JsonValue } from "../../../../../core/index.ts";
import { defaultAutomationStudioFlowSettingsMetadata } from "../../../../../flows/authoring/model/index.ts";
import type { AutomationStudioFlowDocument } from "../../../../../engine/automation/tests/fixture-contracts.ts";
import { AUTOMATION_STUDIO_DEFAULT_NODE_RETRY_POLICY, automationStudioNodeRetryPolicy } from "../../../../../engine/automation/index.ts";
import { automationStudioLifecycleBudget } from "../../../../../engine/automation/lifecycle/index.ts";
import { AUTOMATION_STUDIO_EMPTY_LIFECYCLE_LEDGER, chargeAutomationStudioLifecycleBudget, type AutomationStudioLifecycleCharge, type AutomationStudioLifecycleLedger } from "../../../../../engine/automation/lifecycle/index.ts";
import { automationStudioHandlerOccurrenceKey } from "../../../../../engine/automation/lifecycle/index.ts";

/** A budget a caller stated, as a part run or a trial states one; a run states none by default (t1131). */
const budget = automationStudioLifecycleBudget({ maxHandlerRunsPerIncident: 3, maxHandlerRunsPerRun: 12, maxReroutesPerRun: 2, maxRecoveryAttemptsPerSubflow: 2 });

function spend(ledger: AutomationStudioLifecycleLedger, charge: AutomationStudioLifecycleCharge, within = budget): AutomationStudioLifecycleLedger {
  const result = chargeAutomationStudioLifecycleBudget(ledger, within, charge);
  if (!result.allowed) throw new Error(result.reason);
  return result.ledger;
}

function key(handlerId: string, invocationId: string, arrival: number, evidence: JsonValue = { dialog: "open" }): string {
  return automationStudioHandlerOccurrenceKey({ handlerId, nodeArrival: { invocationId, nodeId: "press", arrival }, conditionEvidence: evidence });
}

describe("lifecycle recovery budget", () => {
  it("states no allowance by default, and a new Flow's settings store none (t1131)", () => {
    expect(automationStudioLifecycleBudget()).toEqual({});
    const stored = (defaultAutomationStudioFlowSettingsMetadata().trainingModeSettings as { recoveryBudget?: Record<string, number> }).recoveryBudget;
    expect(stored).toBeUndefined();
    expect(automationStudioLifecycleBudget({ maxReroutesPerRun: 5, maxHandlerRunsPerRun: 4.7, maxHandlerRunsPerIncident: -1 })).toEqual({ maxHandlerRunsPerRun: 4, maxRoutesPerRun: 5 });
  });

  it("with no stated allowance, runs handlers and routes past the old 3, 12 and 2", () => {
    const unstated = automationStudioLifecycleBudget();
    let ledger = AUTOMATION_STUDIO_EMPTY_LIFECYCLE_LEDGER;
    for (let index = 0; index < 50; index += 1) {
      ledger = spend(ledger, { kind: "handler_run", incidentId: "inc-1", occurrenceKey: key("h", "inv-1", index), maxRuns: 1 }, unstated);
      ledger = spend(ledger, { kind: "route", incidentId: "inc-1" }, unstated);
      ledger = spend(ledger, { kind: "alternative", incidentId: "inc-1" }, unstated);
    }
    expect(ledger).toMatchObject({ handlerRunsForRun: 50, routesForRun: 50, incidents: { "inc-1": { handlerRuns: 50, alternatives: 50 } } });
    // The same handler for the same occurrence still runs once: that is the run not repeating itself, not a count.
    expect(chargeAutomationStudioLifecycleBudget(ledger, unstated, { kind: "handler_run", incidentId: "inc-1", occurrenceKey: key("h", "inv-1", 0), maxRuns: 1 }).allowed).toBe(false);
  });

  it("refuses the same handler for the same occurrence, and allows it at a new arrival or new evidence", () => {
    const first = key("child/h-1", "inv-2", 1);
    const ledger = spend(AUTOMATION_STUDIO_EMPTY_LIFECYCLE_LEDGER, { kind: "handler_run", incidentId: "inc-1", occurrenceKey: first, maxRuns: 1 });
    const again = chargeAutomationStudioLifecycleBudget(ledger, budget, { kind: "handler_run", incidentId: "inc-1", occurrenceKey: first, maxRuns: 1 });
    expect(again).toMatchObject({ allowed: false, reason: expect.stringContaining("already run for this occurrence") });
    expect(again.ledger).toBe(ledger);
    expect(chargeAutomationStudioLifecycleBudget(ledger, budget, { kind: "handler_run", incidentId: "inc-1", occurrenceKey: first, maxRuns: 2 }).allowed).toBe(true);
    expect(chargeAutomationStudioLifecycleBudget(ledger, budget, { kind: "handler_run", incidentId: "inc-1", occurrenceKey: key("child/h-1", "inv-2", 2), maxRuns: 1 }).allowed).toBe(true);
    expect(chargeAutomationStudioLifecycleBudget(ledger, budget, { kind: "handler_run", incidentId: "inc-1", occurrenceKey: key("child/h-1", "inv-2", 1, { dialog: "other" }), maxRuns: 1 }).allowed).toBe(true);
  });

  it("caps handler runs per incident where a caller stated it, and carries the incident across frames", () => {
    // The incident opened in the child frame (inv-2) and moved to its Call Subflow node in the parent (inv-1).
    let ledger = spend(AUTOMATION_STUDIO_EMPTY_LIFECYCLE_LEDGER, { kind: "handler_run", incidentId: "inc-1", occurrenceKey: key("child/h-1", "inv-2", 1), maxRuns: 1 });
    ledger = spend(ledger, { kind: "handler_run", incidentId: "inc-1", occurrenceKey: key("child/h-2", "inv-2", 1), maxRuns: 1 });
    ledger = spend(ledger, { kind: "handler_run", incidentId: "inc-1", occurrenceKey: key("parent/h-3", "inv-1", 1), maxRuns: 1 });
    expect(ledger.incidents["inc-1"]?.handlerRuns).toBe(3);
    expect(chargeAutomationStudioLifecycleBudget(ledger, budget, { kind: "handler_run", incidentId: "inc-1", occurrenceKey: key("recovery/h-4", "inv-1", 1), maxRuns: 1 }))
      .toMatchObject({ allowed: false, reason: expect.stringContaining("incident has used its 3") });
    // A new incident still has its own allowance.
    expect(chargeAutomationStudioLifecycleBudget(ledger, budget, { kind: "handler_run", incidentId: "inc-2", occurrenceKey: key("recovery/h-4", "inv-1", 2), maxRuns: 1 }).allowed).toBe(true);
  });

  it("caps handler runs per run where a caller stated it, whatever frame or incident they ran in", () => {
    let ledger = AUTOMATION_STUDIO_EMPTY_LIFECYCLE_LEDGER;
    for (let index = 0; index < 12; index += 1) {
      ledger = spend(ledger, { kind: "handler_run", incidentId: `inc-${index}`, occurrenceKey: key("h", `inv-${index % 3}`, index), maxRuns: 1 });
    }
    expect(chargeAutomationStudioLifecycleBudget(ledger, budget, { kind: "handler_run", incidentId: "inc-99", occurrenceKey: key("h", "inv-9", 99), maxRuns: 1 }))
      .toMatchObject({ allowed: false, reason: expect.stringContaining("run has used its 12") });
  });

  it("caps routes per run and alternatives per incident where a caller stated them", () => {
    let ledger = spend(spend(AUTOMATION_STUDIO_EMPTY_LIFECYCLE_LEDGER, { kind: "route", incidentId: "inc-1" }), { kind: "route", incidentId: "inc-2" });
    expect(chargeAutomationStudioLifecycleBudget(ledger, budget, { kind: "route", incidentId: "inc-3" }).allowed).toBe(false);
    ledger = spend(spend(ledger, { kind: "alternative", incidentId: "inc-1" }), { kind: "alternative", incidentId: "inc-1" });
    expect(chargeAutomationStudioLifecycleBudget(ledger, budget, { kind: "alternative", incidentId: "inc-1" }).allowed).toBe(false);
    expect(chargeAutomationStudioLifecycleBudget(ledger, budget, { kind: "alternative", incidentId: "inc-2" }).allowed).toBe(true);
  });

  it("never counts the optional way-on or a retry attempt, and never lowers the four-attempt floor", () => {
    const zero = automationStudioLifecycleBudget({ maxReroutesPerRun: 0, maxRecoveryAttemptsPerSubflow: 0, maxHandlerRunsPerRun: 0, maxHandlerRunsPerIncident: 0, maxRetriesPerAction: 0 });
    for (const charge of [{ kind: "optional_way_on" }, { kind: "retry_attempt" }] as const) {
      const result = chargeAutomationStudioLifecycleBudget(AUTOMATION_STUDIO_EMPTY_LIFECYCLE_LEDGER, zero, charge);
      expect(result).toEqual({ allowed: true, ledger: AUTOMATION_STUDIO_EMPTY_LIFECYCLE_LEDGER });
    }
    const flow: AutomationStudioFlowDocument = { schemaVersion: "0.1", flowId: "f", ownerKind: "routine", ownerId: "o", name: "f", nodes: [{ id: "press", definitionId: "web.press" }], edges: [], createdAt: 0, updatedAt: 0 } as AutomationStudioFlowDocument;
    const policy = automationStudioNodeRetryPolicy(flow, flow.nodes[0]!, { recoveryBudget: { maxRetriesPerAction: 0, maxReroutesPerRun: 0, maxRecoveryAttemptsPerSubflow: 0 } });
    expect(policy.maxAttempts).toBe(AUTOMATION_STUDIO_DEFAULT_NODE_RETRY_POLICY.maxAttempts);
    expect(policy.maxAttempts).toBe(4);
  });
});
