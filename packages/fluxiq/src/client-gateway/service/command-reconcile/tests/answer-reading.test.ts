import { describe, expect, it } from "vitest";
import { clientGatewayReconciledResult } from "../reconciled-result.ts";
import { readClientGatewayReconcileAnswer } from "../answer-reading.ts";
import { clientGatewaySessionAnswersReconcile } from "../session-answers.ts";

describe("reading a client's reconcile answer", () => {
  it("takes each closed state for the command asked about", () => {
    for (const state of ["not_seen", "running", "unknown"] as const) {
      expect(readClientGatewayReconcileAnswer("command.1", { commandId: "command.1", state })).toEqual({ commandId: "command.1", state });
    }
    expect(readClientGatewayReconcileAnswer("command.1", { commandId: "command.1", state: "landed", result: { commandId: "command.1", status: "succeeded" } })).toEqual({ commandId: "command.1", state: "landed", result: { commandId: "command.1", status: "succeeded" } });
  });

  it("is no answer for another command, an unknown word, or a value that is not an object", () => {
    expect(readClientGatewayReconcileAnswer("command.1", { commandId: "command.2", state: "not_seen" })).toBeUndefined();
    expect(readClientGatewayReconcileAnswer("command.1", { commandId: "command.1", state: "maybe" })).toBeUndefined();
    expect(readClientGatewayReconcileAnswer("command.1", ["not_seen"])).toBeUndefined();
  });

  it("reads a landed answer without this command's kept result as unknown", () => {
    expect(readClientGatewayReconcileAnswer("command.1", { commandId: "command.1", state: "landed" })).toEqual({ commandId: "command.1", state: "unknown" });
    expect(readClientGatewayReconcileAnswer("command.1", { commandId: "command.1", state: "landed", result: { commandId: "command.1", status: "done" } })).toEqual({ commandId: "command.1", state: "unknown" });
  });

  it("keeps whether an unknown act can last only when it is said as true or false, and only on unknown", () => {
    expect(readClientGatewayReconcileAnswer("command.1", { commandId: "command.1", state: "unknown", lasting: false })).toEqual({ commandId: "command.1", state: "unknown", lasting: false });
    expect(readClientGatewayReconcileAnswer("command.1", { commandId: "command.1", state: "unknown", lasting: true })).toEqual({ commandId: "command.1", state: "unknown", lasting: true });
    expect(readClientGatewayReconcileAnswer("command.1", { commandId: "command.1", state: "unknown", lasting: "no" })).toEqual({ commandId: "command.1", state: "unknown" });
    expect(readClientGatewayReconcileAnswer("command.1", { commandId: "command.1", state: "running", lasting: false })).toEqual({ commandId: "command.1", state: "running" });
  });
});

describe("the result a reconciled command settles with", () => {
  it("reads a kept interrupted result as any result is read", () => {
    const result = clientGatewayReconciledResult("command.1", { commandId: "command.1", state: "landed", result: { commandId: "command.1", status: "interrupted", payload: { status: "interrupted" } } }, 100);
    expect(result).toMatchObject({ commandId: "command.1", status: "unknown", metadata: { reconciled: "landed" } });
  });

  it("is a retryable failure that did nothing for an unknown act that cannot last, and timed_out for any other unknown", () => {
    expect(clientGatewayReconciledResult("command.1", { commandId: "command.1", state: "unknown", lasting: false }, 100)).toMatchObject({
      status: "failed",
      failure: { category: "timeout", code: "client_gateway.command_unknown_not_lasting", retryable: true, stage: "dispatch", effect: "unacted" },
      payload: { status: "unknown_not_lasting" },
      metadata: { reconciled: "unknown" }
    });
    expect(clientGatewayReconciledResult("command.1", { commandId: "command.1", state: "unknown", lasting: true }, 100)).toMatchObject({ status: "timed_out", metadata: { reconciled: "unknown" } });
    expect(clientGatewayReconciledResult("command.1", { commandId: "command.1", state: "unknown" }, 100)).toMatchObject({ status: "timed_out", metadata: { reconciled: "unknown" } });
  });

  it("is timed_out for a command sent as lasting, whatever its client says of the act, and its kept lost answer is unknown", () => {
    for (const answer of [{ state: "unknown" }, { state: "unknown", lasting: false }, { state: "running" }] as const) {
      expect(clientGatewayReconciledResult("command.1", { commandId: "command.1", ...answer }, 100, true)).toMatchObject({ status: "timed_out", metadata: { reconciled: answer.state } });
    }
    const kept = { commandId: "command.1", status: "failed", failure: { category: "timeout", code: "kiosk.lost", retryable: true, effect: "unacted" }, payload: { status: "answer_not_kept" } } as const;
    expect(clientGatewayReconciledResult("command.1", { commandId: "command.1", state: "landed", result: kept }, 100, true)).toMatchObject({ status: "unknown", failure: { effect: "ambiguous" }, metadata: { reconciled: "landed" } });
    expect(clientGatewayReconciledResult("command.1", undefined, 100, true)).toMatchObject({ status: "timed_out" });
  });

  it("is a retryable failure that did nothing for a command sent as one that cannot last, whatever else is said", () => {
    for (const answer of [{ state: "unknown" }, { state: "unknown", lasting: true }, { state: "running" }] as const) {
      expect(clientGatewayReconciledResult("command.1", { commandId: "command.1", ...answer }, 100, false)).toMatchObject({ status: "failed", failure: { retryable: true, effect: "unacted" }, payload: { status: "unknown_not_lasting" }, metadata: { reconciled: answer.state } });
    }
    expect(clientGatewayReconciledResult("command.1", undefined, 100, false)).toMatchObject({ status: "failed", failure: { retryable: true, effect: "unacted" } });
  });

  it("is made again where the client never received it, and is what it kept where it landed, lasting or not", () => {
    for (const lasting of [true, false]) {
      expect(clientGatewayReconciledResult("command.1", { commandId: "command.1", state: "not_seen" }, 100, lasting)).toMatchObject({ status: "failed", failure: { code: "client_gateway.command_not_seen", retryable: true, effect: "unacted" } });
      expect(clientGatewayReconciledResult("command.1", { commandId: "command.1", state: "landed", result: { commandId: "command.1", status: "succeeded" } }, 100, lasting)).toMatchObject({ status: "succeeded", metadata: { reconciled: "landed" } });
    }
  });

  it("is today's timed_out, unmarked, when nobody was asked", () => {
    expect(clientGatewayReconciledResult("command.1", undefined, 100)).toEqual({ commandId: "command.1", status: "timed_out", message: "Client action timed out after 100ms." });
  });
});

describe("whether a session answers", () => {
  it("only when a capability it declared says so", () => {
    expect(clientGatewaySessionAnswersReconcile({ capabilities: [{ id: "web.actions.reconcile", kind: "action", metadata: { answersReconcile: true } }] })).toBe(true);
    expect(clientGatewaySessionAnswersReconcile({ capabilities: [{ id: "web.actions.reconcile", kind: "action", metadata: { dedupe: "commandId" } }] })).toBe(false);
    expect(clientGatewaySessionAnswersReconcile({ capabilities: [] })).toBe(false);
  });
});
