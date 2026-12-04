import { describe, expect, it } from "vitest";
import { CLIENT_GATEWAY_COMMAND_RUNNING_CODE } from "../../lost-answer/index.ts";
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

  it("is timed_out for an unknown to a command that said neither, whatever its client says of whether the act can last", () => {
    for (const said of [{ lasting: false }, { lasting: true }, {}]) {
      expect(clientGatewayReconciledResult("command.1", { commandId: "command.1", state: "unknown", ...said }, 100)).toEqual({ commandId: "command.1", status: "timed_out", message: "Client action timed out after 100ms.", metadata: { reconciled: "unknown" } });
    }
  });

  it.each([true, false])("is timed_out with what it did unknown, whatever its client says of the act, and its kept lost answer is unknown (lasting: %s)", (lasting) => {
    for (const answer of [{ state: "unknown" }, { state: "unknown", lasting: false }, { state: "unknown", lasting: true }] as const) {
      expect(clientGatewayReconciledResult("command.1", { commandId: "command.1", ...answer }, 100, lasting)).toMatchObject({ status: "timed_out", failure: { category: "ambiguous_or_unknown", code: "client_gateway.answer_lost", retryable: false, effect: "ambiguous" }, metadata: { reconciled: "unknown" } });
    }
    expect(clientGatewayReconciledResult("command.1", { commandId: "command.1", state: "running" }, 100, lasting)).toMatchObject({ status: "timed_out", failure: { code: CLIENT_GATEWAY_COMMAND_RUNNING_CODE, retryable: false, effect: "ambiguous" }, metadata: { reconciled: "running" } });
    const kept = { commandId: "command.1", status: "failed", failure: { category: "timeout", code: "kiosk.lost", retryable: true, effect: "unacted" }, payload: { status: "answer_not_kept" } } as const;
    expect(clientGatewayReconciledResult("command.1", { commandId: "command.1", state: "landed", result: kept }, 100, lasting)).toMatchObject({ status: "unknown", failure: { effect: "ambiguous" }, metadata: { reconciled: "landed" } });
    expect(clientGatewayReconciledResult("command.1", undefined, 100, lasting)).toMatchObject({ status: "timed_out", failure: { effect: "ambiguous" } });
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
