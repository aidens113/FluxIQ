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

  it("drops a command whose answer Core took the moment it closes, whoever its client is", () => {
    const history = new ClientGatewayCommandHistory(() => 1);
    open(history, "command.settled");
    history.closed("command.settled", "settled");
    expect(history.intake(sender, answer("command.settled"))).toEqual({ kind: "unknown_command" });
  });

  it("files one late result for a command Core gave up on, then forgets it", () => {
    const history = new ClientGatewayCommandHistory(() => 1);
    open(history, "command.timed");
    history.closed("command.timed", "timed_out");
    expect(history.intake(sender, answer("command.timed")).kind).toBe("late");
    expect(history.intake(sender, answer("command.timed")), "one result per command").toEqual({ kind: "unknown_command" });
  });

  it("on a retirement's acknowledgement, drops the ids it does not name and keeps a named one until its result is filed", () => {
    const history = new ClientGatewayCommandHistory(() => 1);
    for (const commandId of ["command.a", "command.b", "command.c"]) {
      open(history, commandId);
      history.closed(commandId, "timed_out");
      history.retiring(commandId);
    }
    expect(history.forgotten(sender.clientId, { retired: ["command.a", "command.b", "command.c"], reporting: ["command.c"] })).toBe(true);
    expect(history.intake(sender, answer("command.a"))).toEqual({ kind: "unknown_command" });
    expect(history.intake(sender, answer("command.b"))).toEqual({ kind: "unknown_command" });
    expect(history.intake(sender, answer("command.c")).kind, "named: its result is still coming").toBe("late");
    expect(history.intake(sender, answer("command.c"))).toEqual({ kind: "unknown_command" });
  });

  it("never drops on a retirement's acknowledgement an open command, nor a closed one that was never retired", () => {
    const history = new ClientGatewayCommandHistory(() => 1);
    open(history, "command.open");
    open(history, "command.unretired");
    history.closed("command.unretired", "uncertain");
    expect(history.forgotten(sender.clientId, { retired: ["command.open", "command.unretired", "command.unknown"], reporting: [] })).toBe(true);
    expect(history.route("command.open")).toEqual({ sessionId: sender.sessionId, clientId: sender.clientId });
    expect(history.intake(sender, answer("command.unretired")).kind).toBe("late");
  });

  it("on a declaration's acknowledgement, drops what that declaration covered but not a command that closed after it went out", () => {
    const history = new ClientGatewayCommandHistory(() => 1);
    open(history, "command.before");
    open(history, "command.reported");
    open(history, "command.after");
    history.closed("command.before", "timed_out");
    history.closed("command.reported", "closed");
    history.declared(sender.clientId, "session.2");
    history.closed("command.after", "uncertain");
    expect(history.forgotten(sender.clientId, { declarationSessionId: "session.2", reporting: ["command.reported"] })).toBe(true);
    expect(history.intake(sender, answer("command.before"))).toEqual({ kind: "unknown_command" });
    expect(history.intake(sender, answer("command.reported")).kind).toBe("late");
    expect(history.intake(sender, answer("command.after")).kind, "it closed after the declaration, so its retirement covers it").toBe("late");
  });

  it("changes nothing when an acknowledgement names another client's command", () => {
    const history = new ClientGatewayCommandHistory(() => 1);
    open(history, "command.mine");
    history.opened({ commandId: "command.other", sessionId: "session.9", clientId: "client.9", actionType: "example.press", durable: false });
    for (const commandId of ["command.mine", "command.other"]) {
      history.closed(commandId, "timed_out");
      history.retiring(commandId);
    }
    expect(history.forgotten(sender.clientId, { retired: ["command.mine", "command.other"], reporting: [] })).toBe(false);
    expect(history.forgotten(sender.clientId, { retired: ["command.mine"], reporting: ["command.other"] })).toBe(false);
    expect(history.intake(sender, answer("command.mine")).kind).toBe("late");
    expect(history.intake({ sessionId: "session.9", clientId: "client.9" }, answer("command.other")).kind).toBe("late");
  });

  it("keeps a command that closes after its first session was dropped while its client is known, and drops every record of a client with no session left", () => {
    const known = new Set([sender.clientId]);
    const history = new ClientGatewayCommandHistory(() => 1, { clientKnown: (clientId) => known.has(clientId) });
    open(history, "command.kept");
    open(history, "command.late-close");
    history.sessionGone(sender.sessionId, sender.clientId);
    history.closed("command.kept", "timed_out");
    expect(history.intake({ sessionId: "session.2", clientId: sender.clientId }, answer("command.kept")).kind, "its client is still known on another session").toBe("late");
    open(history, "command.kept");
    history.closed("command.kept", "timed_out");
    known.delete(sender.clientId);
    history.sessionGone("session.unrelated", sender.clientId);
    expect(history.intake(sender, answer("command.kept"))).toEqual({ kind: "unknown_command" });
    expect(history.route("command.late-close"), "an open command outlives its client's sessions").toBeDefined();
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

  it("on a session going, looks only at that session's declarations and, when its client is gone, that client's commands", () => {
    const asked: string[] = [];
    const known = new Set(["client.a", "client.b"]);
    const history = new ClientGatewayCommandHistory(() => 1, {
      clientKnown: (clientId) => {
        asked.push(clientId);
        return known.has(clientId);
      }
    });
    for (let index = 0; index < 500; index += 1) {
      history.opened({ commandId: `other.${index}`, sessionId: "session.b", clientId: "client.b", actionType: "example.press", durable: false });
      history.closed(`other.${index}`, "timed_out");
    }
    history.opened({ commandId: "mine.1", sessionId: "session.a1", clientId: "client.a", actionType: "example.press", durable: false });
    history.closed("mine.1", "timed_out");
    asked.length = 0;
    history.sessionGone("session.a1", "client.a");
    expect(asked, "one presence check, for the dropped session's client").toEqual(["client.a"]);
    expect(history.intake({ sessionId: "session.b", clientId: "client.b" }, answer("other.0")).kind, "another client's commands are kept").toBe("late");
  });

  it("a session going drops only its client's closed commands, and only once the client has no session left", () => {
    const known = new Set(["client.a", "client.b"]);
    const history = new ClientGatewayCommandHistory(() => 1, { clientKnown: (clientId) => known.has(clientId) });
    const a = { sessionId: "session.a", clientId: "client.a" };
    const b = { sessionId: "session.b", clientId: "client.b" };
    for (const who of [a, b]) {
      history.opened({ commandId: `closed.${who.clientId}`, ...who, actionType: "example.press", durable: false });
      history.closed(`closed.${who.clientId}`, "timed_out");
      history.opened({ commandId: `open.${who.clientId}`, ...who, actionType: "example.press", durable: false });
    }
    history.sessionGone("session.a", "client.a");
    expect(history.intake(a, answer("closed.client.a")).kind, "its client is still known").toBe("late");
    history.opened({ commandId: "closed.client.a", ...a, actionType: "example.press", durable: false });
    history.closed("closed.client.a", "timed_out");
    known.delete("client.a");
    history.sessionGone("session.a", "client.a");
    expect(history.intake(a, answer("closed.client.a")).kind).toBe("unknown_command");
    expect(history.route("open.client.a"), "an open command is kept").toBeDefined();
    expect(history.intake(b, answer("closed.client.b")).kind, "another client's command is untouched").toBe("late");
  });

  it("keeps its per-client and per-session indexes in step as commands are acknowledged, filed and reopened", () => {
    const history = new ClientGatewayCommandHistory(() => 1);
    for (const commandId of ["c.1", "c.2", "c.3"]) {
      open(history, commandId);
      history.closed(commandId, "timed_out");
    }
    history.declared(sender.clientId, "session.2");
    expect(history.intake(sender, answer("c.1")).kind).toBe("late");
    open(history, "c.2");
    expect(history.forgotten(sender.clientId, { declarationSessionId: "session.2", reporting: [] })).toBe(true);
    expect(history.route("c.2"), "reopened, so open and no longer covered").toBeDefined();
    expect(history.intake(sender, answer("c.3"))).toEqual({ kind: "unknown_command" });
    history.sessionGone("session.2", sender.clientId);
    expect(history.forgotten(sender.clientId, { declarationSessionId: "session.2", reporting: [] })).toBe(true);
  });
});
