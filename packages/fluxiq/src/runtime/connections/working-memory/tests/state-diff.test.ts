import { describe, expect, it } from "vitest";
import { viewStateDiffSchema } from "@fluxiq/contracts/connections";
import { defineEnvironment, environmentNodeId, z } from "@fluxiq/contracts/environment-nodes";
import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { computeStateSignature, computeViewStateDiff, ingestEnvironmentView } from "../index.ts";

function buildTestEnvironment() {
  return defineEnvironment({
    id: "triage-queue",
    title: "Triage Queue",
    runtime: "triage-queue",
    attributes: {
      role: { weight: 3 },
      label: { weight: 4 },
      status: { state: true },
      secret_note: { state: true }
    },
    identity: {
      idFrom: ["role", "label"]
    },
    actions: {
      resolve: {
        description: "Resolve a queue item.",
        params: z.object({ target: environmentNodeId() })
      }
    },
    guidance: {
      instructions: "Manage triage items."
    }
  });
}

describe("working-memory state-diff and stateSignature", () => {
  it("computes exact nodesAdded, nodesRemoved, attrsChanged, contextChanged, and dataReturned", () => {
    const environment = buildTestEnvironment();
    const beforeView: EnvironmentView = {
      settled: true,
      context: { view: "queue", filter: "open" },
      nodes: [
        {
          ref: "ref-item-1",
          attributes: { role: "row", label: "Ticket-1", status: "open" },
          actions: ["resolve"]
        },
        {
          ref: "ref-item-2",
          attributes: { role: "row", label: "Ticket-2", status: "open" },
          actions: ["resolve"]
        }
      ]
    };

    const afterView: EnvironmentView = {
      settled: true,
      context: { view: "queue", filter: "closed", badge: "updated" },
      nodes: [
        {
          ref: "ref-item-1-new-pointer",
          attributes: { role: "row", label: "Ticket-1", status: "closed" },
          actions: ["resolve"]
        },
        {
          ref: "ref-item-3",
          attributes: { role: "row", label: "Ticket-3", status: "open" },
          actions: ["resolve"]
        }
      ]
    };

    const beforeState = ingestEnvironmentView({ environment, view: beforeView, viewSequence: 0 });
    const afterState = ingestEnvironmentView({
      environment,
      view: afterView,
      previous: beforeState,
      dataReturned: { count: 1 }
    });

    expect(afterState.stepIndex).toBe(1);
    expect(afterState.diffFromPrevious).toBeDefined();

    const diff = computeViewStateDiff(
      beforeState,
      afterState,
      { count: 1 },
      { actionId: "resolve", recordedAtMs: 500 }
    );
    expect(() => viewStateDiffSchema.parse(diff)).not.toThrow();

    expect(diff.beforeSnapshotId).toBe(beforeState.snapshotId);
    expect(diff.afterSnapshotId).toBe(afterState.snapshotId);
    expect(diff.nodesAdded).toHaveLength(1);
    expect(diff.nodesRemoved).toHaveLength(1);
    expect(diff.attrsChanged).toHaveLength(1);
    expect(diff.attrsChanged[0]?.attribute).toBe("status");
    expect(diff.attrsChanged[0]?.previousValue).toBe("open");
    expect(diff.attrsChanged[0]?.nextValue).toBe("closed");

    expect(diff.contextChanged).toEqual([
      { field: "badge", nextValue: "updated" },
      { field: "filter", previousValue: "open", nextValue: "closed" }
    ]);
    expect(diff.dataReturned).toEqual({ count: 1 });
  });

  it("produces identical stateSignature regardless of client ref or secret values, and changes on visible mutation", () => {
    const environment = buildTestEnvironment();
    const stateA = ingestEnvironmentView({
      environment,
      view: {
        settled: true,
        context: { queue: "inbox" },
        nodes: [
          {
            ref: "ephemeral-ref-alpha",
            attributes: { role: "row", label: "Ticket-9", status: "open", secret_note: "secret-A" },
            secret: ["secret_note"]
          }
        ]
      }
    });

    const stateB = ingestEnvironmentView({
      environment,
      view: {
        settled: true,
        context: { queue: "inbox" },
        nodes: [
          {
            ref: "ephemeral-ref-beta",
            attributes: { role: "row", label: "Ticket-9", status: "open", secret_note: "secret-B" },
            secret: ["secret_note"]
          }
        ]
      }
    });

    const stateC = ingestEnvironmentView({
      environment,
      view: {
        settled: true,
        context: { queue: "inbox" },
        nodes: [
          {
            ref: "ephemeral-ref-beta",
            attributes: { role: "row", label: "Ticket-9", status: "done" }
          }
        ]
      }
    });

    expect(stateA.stateSignature).toBe(stateB.stateSignature);
    expect(computeStateSignature(stateA)).toBe(stateA.stateSignature);
    expect(stateA.stateSignature).not.toBe(stateC.stateSignature);
  });

  it("computes an initial ViewStateDiff when previous state is undefined", () => {
    const environment = buildTestEnvironment();
    const initial = ingestEnvironmentView({
      environment,
      view: {
        settled: true,
        context: { stage: "start" },
        nodes: [
          {
            ref: "ref-only",
            attributes: { role: "row", label: "First", status: "open" }
          }
        ]
      }
    });

    const diff = computeViewStateDiff(undefined, initial);
    expect(() => viewStateDiffSchema.parse(diff)).not.toThrow();
    expect(diff.beforeSnapshotId).toBeUndefined();
    expect(diff.afterSnapshotId).toBe(initial.snapshotId);
    expect(diff.nodesAdded).toHaveLength(1);
    expect(diff.nodesRemoved).toEqual([]);
    expect(diff.attrsChanged).toEqual([]);
    expect(diff.contextChanged).toEqual([{ field: "stage", nextValue: "start" }]);
  });
});
