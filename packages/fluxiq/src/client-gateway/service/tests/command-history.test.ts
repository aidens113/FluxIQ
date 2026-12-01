import { describe, expect, it } from "vitest";
import { readClientGatewayActionResult } from "../action-result-reading.ts";
import { ClientGatewayCommandHistory } from "../command-history.ts";

const sender = { sessionId: "session.1", clientId: "client.1" };
const answer = (commandId: string) => readClientGatewayActionResult({ commandId, status: "succeeded", message: "page words", payload: { text: "page words" }, target: { selector: "#x" } });

const open = (history: ClientGatewayCommandHistory, commandId: string, sessionId = sender.sessionId) =>
  history.opened({ commandId, sessionId, clientId: sender.clientId, actionType: "example.press", durable: false });

describe("the commands a gateway sent", () => {
  it("keeps every open command's route, however many are open: no count lets the oldest go", () => {
    const history = new ClientGatewayCommandHistory(() => 1);
    for (let index = 0; index < 2_000; index += 1) open(history, `command.${index}`);
    expect(history.route("command.0")).toEqual({ sessionId: sender.sessionId, clientId: sender.clientId });
    expect(history.intake(sender, answer("command.0")).kind).toBe("late");
  });

  it("gives a route only while the command is open", () => {
    const history = new ClientGatewayCommandHistory(() => 1);
    open(history, "command.1");
    history.closed("command.1", "timed_out");
    expect(history.route("command.1")).toBeUndefined();
    expect(history.intake(sender, answer("command.1")).kind, "a closed command's result is still late").toBe("late");
  });

  it("drops a command whose answer Core took once its client is told, and keeps one Core gave up on until the telling session is gone for good", () => {
    const history = new ClientGatewayCommandHistory(() => 1);
    open(history, "command.settled");
    open(history, "command.timed");
    history.told("command.settled", "session.1");
    expect(history.intake(sender, answer("command.settled")).kind, "an open command is never told").toBe("late");
    history.closed("command.settled", "settled");
    history.closed("command.timed", "timed_out");
    history.told("command.settled", "session.1");
    history.told("command.timed", "session.2");
    expect(history.intake(sender, answer("command.settled"))).toEqual({ kind: "unknown_command" });
    history.sessionGone("session.1");
    expect(history.intake(sender, answer("command.timed")).kind, "kept until the session it was told on is gone, not the one it went to").toBe("late");
    history.sessionGone("session.2");
    expect(history.intake(sender, answer("command.timed"))).toEqual({ kind: "unknown_command" });
  });

  it("tells a declaration's client of every closed command not told yet, and leaves other clients and open commands alone", () => {
    const history = new ClientGatewayCommandHistory(() => 1);
    open(history, "command.settled");
    open(history, "command.timed");
    open(history, "command.open");
    history.opened({ commandId: "command.other", sessionId: "session.9", clientId: "client.9", actionType: "example.press", durable: false });
    for (const commandId of ["command.settled", "command.timed", "command.other"]) history.closed(commandId, commandId === "command.settled" ? "settled" : "timed_out");
    history.declared(sender.clientId, "session.2");
    expect(history.intake(sender, answer("command.settled"))).toEqual({ kind: "unknown_command" });
    history.sessionGone(sender.sessionId);
    expect(history.intake(sender, answer("command.timed")).kind, "now told on session.2").toBe("late");
    expect(history.route("command.open")).toEqual({ sessionId: sender.sessionId, clientId: sender.clientId });
    history.sessionGone("session.2");
    expect(history.intake(sender, answer("command.timed"))).toEqual({ kind: "unknown_command" });
    expect(history.intake({ sessionId: "session.9", clientId: "client.9" }, answer("command.other")).kind).toBe("late");
  });

  it("keeps a command never told until the session it went to is gone for good, and drops one that closes after that", () => {
    const known = new Set([sender.sessionId]);
    const history = new ClientGatewayCommandHistory(() => 1, (sessionId) => known.has(sessionId));
    open(history, "command.untold");
    open(history, "command.late-close");
    history.closed("command.untold", "settled");
    history.sessionGone("session.other");
    expect(history.intake(sender, answer("command.untold")).kind).toBe("late");
    known.delete(sender.sessionId);
    history.sessionGone(sender.sessionId);
    expect(history.intake(sender, answer("command.untold"))).toEqual({ kind: "unknown_command" });
    expect(history.route("command.late-close"), "an open command outlives its session").toBeDefined();
    history.closed("command.late-close", "uncertain");
    expect(history.intake(sender, answer("command.late-close"))).toEqual({ kind: "unknown_command" });
  });

  it("keeps the first closure, drops an owner that is not a pair of plain ids, and records no words the client sent", () => {
    let now = 10;
    const history = new ClientGatewayCommandHistory(() => now);
    history.opened({ commandId: "command.1", sessionId: sender.sessionId, clientId: sender.clientId, actionType: "example.press", durable: false, owner: { projectId: "project 1", runId: "run.1" } });
    now = 20;
    history.closed("command.1", "timed_out");
    now = 30;
    history.closed("command.1", "settled");
    const intake = history.intake(sender, answer("command.1"));
    expect(intake).toEqual({ kind: "late", late: {
      commandId: "command.1", actionType: "example.press", durable: false, closedAs: "timed_out",
      dispatchedAt: 10, closedAt: 20, receivedAt: 30, status: "succeeded", reportedStatus: "succeeded", interrupted: false, sameSession: true
    } });
    expect(JSON.stringify(intake)).not.toContain("page words");
  });

  it("refuses a result from a client the command was not sent to", () => {
    const history = new ClientGatewayCommandHistory(() => 1);
    history.opened({ commandId: "command.1", sessionId: sender.sessionId, clientId: sender.clientId, actionType: "example.press", durable: false });
    expect(history.intake({ sessionId: "session.2", clientId: "client.2" }, answer("command.1"))).toEqual({ kind: "foreign_client" });
  });
});
