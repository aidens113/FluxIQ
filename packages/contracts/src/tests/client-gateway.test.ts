// The host lease on client gateway action commands (automation-project-agents-plan,
// `Host resources and concurrency`): optional on the wire, and every refusal
// code a valid failure-record code for the refusal both sides report.
//
// Gateway 0.2 (hosted production plan) is additive: every 0.1 message is still
// a valid message, a 0.1 client meets only optional additions and two message
// types it may ignore, and the stamped version still speaks 0.1's major.
import { describe, expect, expectTypeOf, it } from "vitest";
import {
  CLIENT_GATEWAY_HOST_LEASE_REFUSAL_CODES,
  CLIENT_GATEWAY_PROJECT_FOCUS_REFUSAL_CODES,
  CLIENT_GATEWAY_PROTOCOL_VERSION,
  type ClientGatewayActionCommand,
  type ClientGatewayClientHello,
  type ClientGatewayClientMessage,
  type ClientGatewayCommandsForgotten,
  type ClientGatewayConversationChanged,
  type ClientGatewayHostLease,
  type ClientGatewayManagedHost,
  type ClientGatewayOutstandingCommands,
  type ClientGatewayServerMessage,
  type ClientGatewaySession,
  type ClientGatewayTrustedClient
} from "../client-gateway.ts";
import { parseAutomationStudioFailureRecord } from "../failure/index.ts";
import { CLIENT_GATEWAY_PROTOCOL_VERSIONS, parseClientGatewayRunContext } from "../platform/index.ts";

describe("client gateway host lease contract", () => {
  it("keeps a command without a lease valid and carries one when stamped", () => {
    const lease: ClientGatewayHostLease = { resourceKey: "resource-1", epoch: 1, holder: { role: "builder", briefId: "brief.a" } };
    const plain: ClientGatewayActionCommand = { actionType: "synthetic.act", lasting: false };
    const leased: ClientGatewayActionCommand = { ...plain, lease };
    expect(Object.hasOwn(plain, "lease")).toBe(false);
    expect(JSON.parse(JSON.stringify(leased))).toEqual({ actionType: "synthetic.act", lasting: false, lease });
  });

  it("names three frozen refusal codes", () => {
    expect(Object.isFrozen(CLIENT_GATEWAY_HOST_LEASE_REFUSAL_CODES)).toBe(true);
    expect(CLIENT_GATEWAY_HOST_LEASE_REFUSAL_CODES).toEqual({ stale: "host_lease.stale", holderMismatch: "host_lease.holder_mismatch", missing: "host_lease.missing" });
  });

  it.each(Object.values(CLIENT_GATEWAY_HOST_LEASE_REFUSAL_CODES))("%s parses as a blocked, unretryable, unacted dispatch failure", (code) => {
    const record = { category: "blocked_by_capability_or_policy", code, retryable: false, stage: "dispatch", effect: "unacted" };
    expect(parseAutomationStudioFailureRecord(record)).toEqual(record);
  });
});

describe("client gateway 0.2 compatibility with 0.1", () => {
  const envelope = { id: "m1", protocolVersion: "0.1", timestamp: 1 } as const;

  it("keeps every 0.1 server payload valid as written", () => {
    const messages: ClientGatewayServerMessage[] = [
      { ...envelope, type: "server.pairing_required", payload: { referenceCode: "ABCDEFGH", reason: "approve in the panel" } },
      { ...envelope, type: "server.session_ready", payload: { sessionId: "s1", token: "t1", projectId: null } },
      { ...envelope, type: "server.execute_action", payload: { commandId: "c1", actionType: "synthetic.act", lasting: true } }
    ];
    expect(messages.map((message) => message.type)).toEqual(["server.pairing_required", "server.session_ready", "server.execute_action"]);
  });

  it("keeps a 0.1 hello valid and adds clientLabel to its metadata", () => {
    const legacy: ClientGatewayClientHello = { clientType: "extension", token: "t", metadata: { domainId: "web", anything: [1, "two"] } };
    const labelled: ClientGatewayClientHello = { ...legacy, metadata: { ...legacy.metadata, clientLabel: "Work laptop" } };
    expect(labelled.metadata?.clientLabel).toBe("Work laptop");
    expectTypeOf<NonNullable<ClientGatewayClientHello["metadata"]>["clientLabel"]>().toEqualTypeOf<string | undefined>();
  });

  it("adds only optional fields to existing payloads", () => {
    type SessionReady = Extract<ClientGatewayServerMessage, { type: "server.session_ready" }>["payload"];
    type PairingRequired = Extract<ClientGatewayServerMessage, { type: "server.pairing_required" }>["payload"];
    expectTypeOf<{ sessionId: string; token: string }>().toMatchTypeOf<SessionReady>();
    expectTypeOf<{ reason: string }>().toMatchTypeOf<PairingRequired>();
    expectTypeOf<{ actionType: string; lasting: boolean }>().toMatchTypeOf<ClientGatewayActionCommand>();
  });

  it("requires every action command to say whether its act can last", () => {
    expectTypeOf<{ actionType: string }>().not.toMatchTypeOf<ClientGatewayActionCommand>();
    expectTypeOf<ClientGatewayActionCommand["lasting"]>().toEqualTypeOf<boolean>();
  });

  it("adds server.revoked and server.going_away as new message types", () => {
    const revoked: ClientGatewayServerMessage = { ...envelope, type: "server.revoked", payload: { reason: "revoked_by_user" } };
    const goingAway: ClientGatewayServerMessage = { ...envelope, type: "server.going_away", payload: { reason: "restart", retryAfterMs: 5_000 } };
    expect([revoked.type, goingAway.type]).toEqual(["server.revoked", "server.going_away"]);
  });

  it("keeps a bare reconcile question valid, adds the session it went on, and adds server.retire_commands", () => {
    const bare: ClientGatewayServerMessage = { ...envelope, type: "server.reconcile_command", payload: { commandId: "c1" } };
    const full: ClientGatewayServerMessage = { ...envelope, type: "server.reconcile_command", payload: { commandId: "c1", sessionId: "s1" } };
    const retire: ClientGatewayServerMessage = { ...envelope, type: "server.retire_commands", payload: { commandIds: ["c1", "c2"] } };
    const answer: ClientGatewayClientMessage = { ...envelope, type: "client.reconcile_result", payload: { commandId: "c1", state: "unknown" } };
    expect([bare.type, full.type, retire.type, answer.type]).toEqual(["server.reconcile_command", "server.reconcile_command", "server.retire_commands", "client.reconcile_result"]);
    expectTypeOf<Extract<ClientGatewayServerMessage, { type: "server.retire_commands" }>["payload"]>().toEqualTypeOf<{ commandIds: string[] }>();
  });

  it("adds server.outstanding_commands, naming each earlier command with the session it went on, and allows naming none", () => {
    const declared: ClientGatewayServerMessage = { ...envelope, type: "server.outstanding_commands", payload: { sessionId: "s2", commands: [{ commandId: "c1", sessionId: "s1" }] } };
    const none: ClientGatewayServerMessage = { ...envelope, type: "server.outstanding_commands", payload: { sessionId: "s2", commands: [] } };
    expect([declared.type, none.type]).toEqual(["server.outstanding_commands", "server.outstanding_commands"]);
    expect(JSON.parse(JSON.stringify(declared)).payload).toEqual({ sessionId: "s2", commands: [{ commandId: "c1", sessionId: "s1" }] });
    expectTypeOf<Extract<ClientGatewayServerMessage, { type: "server.outstanding_commands" }>["payload"]>().toEqualTypeOf<ClientGatewayOutstandingCommands>();
    expectTypeOf<ClientGatewayOutstandingCommands>().toEqualTypeOf<{ sessionId: string; commands: { commandId: string; sessionId: string }[] }>();
  });

  it("adds client.commands_forgotten, acknowledging a retirement or a declaration and naming what will still be reported", () => {
    const retired: ClientGatewayClientMessage = { ...envelope, type: "client.commands_forgotten", payload: { retired: ["c1", "c2"], reporting: ["c2"] } };
    const declared: ClientGatewayClientMessage = { ...envelope, type: "client.commands_forgotten", payload: { declarationSessionId: "s2", reporting: [] } };
    expect([retired.type, declared.type]).toEqual(["client.commands_forgotten", "client.commands_forgotten"]);
    expectTypeOf<Extract<ClientGatewayClientMessage, { type: "client.commands_forgotten" }>["payload"]>().toEqualTypeOf<ClientGatewayCommandsForgotten>();
    expectTypeOf<ClientGatewayCommandsForgotten>().toEqualTypeOf<{ retired?: string[]; declarationSessionId?: string; reporting: string[] }>();
  });

  it("carries a run context a client can check, without breaking a command that has none", () => {
    const runContext = { runId: "run-1", actorUserId: "u1", workspaceId: "ws-1", origin: "panel" as const, startedFromSessionId: "a".repeat(64) };
    const command: ClientGatewayActionCommand = { actionType: "synthetic.act", lasting: true, runContext };
    expect(parseClientGatewayRunContext(JSON.parse(JSON.stringify(command)).runContext)).toEqual(runContext);
    expect(parseClientGatewayRunContext(({ actionType: "synthetic.act", lasting: true } as ClientGatewayActionCommand).runContext)).toBeNull();
  });

  it("stamps a version the contract describes, under the same major as 0.2", () => {
    expect(CLIENT_GATEWAY_PROTOCOL_VERSIONS).toContain(CLIENT_GATEWAY_PROTOCOL_VERSION);
    expect(CLIENT_GATEWAY_PROTOCOL_VERSION.split(".")[0]).toBe("0");
  });
});

describe("managed host enrolment is additive", () => {
  it("keeps a hello without a ticket valid and carries one when a managed host is enrolled", () => {
    const plain: ClientGatewayClientHello = { clientType: "extension", metadata: { domainId: "web" } };
    const enrolling: ClientGatewayClientHello = { ...plain, enrolmentTicket: "fxet_example" };
    expect(Object.hasOwn(plain, "enrolmentTicket")).toBe(false);
    expect(JSON.parse(JSON.stringify(enrolling))).toEqual({ clientType: "extension", metadata: { domainId: "web" }, enrolmentTicket: "fxet_example" });
    expectTypeOf<ClientGatewayClientHello["enrolmentTicket"]>().toEqualTypeOf<string | undefined>();
  });

  it("adds only optional managed-host fields to the session and the trusted client", () => {
    expectTypeOf<ClientGatewaySession["managedHostId"]>().toEqualTypeOf<string | undefined>();
    expectTypeOf<ClientGatewayTrustedClient["managedHost"]>().toEqualTypeOf<ClientGatewayManagedHost | undefined>();
    expectTypeOf<ClientGatewayManagedHost["profile"]>().toEqualTypeOf<"fresh" | "named">();
  });
});

describe("project focus is additive", () => {
  const envelope = { id: "m1", protocolVersion: "0.1", timestamp: 1 } as const;

  it("names a project or null on client.focus_project, and the project Core moved to on server.project_focused", () => {
    const focus: ClientGatewayClientMessage = { ...envelope, type: "client.focus_project", payload: { projectId: "project.1" } };
    const back: ClientGatewayClientMessage = { ...envelope, type: "client.focus_project", payload: { projectId: null } };
    const focused: ClientGatewayServerMessage = { ...envelope, correlationId: "m1", type: "server.project_focused", payload: { projectId: "project.1" } };
    expect([focus.type, back.type, focused.type]).toEqual(["client.focus_project", "client.focus_project", "server.project_focused"]);
    expectTypeOf<Extract<ClientGatewayClientMessage, { type: "client.focus_project" }>["payload"]>().toEqualTypeOf<{ projectId: string | null }>();
  });

  it("says, unprompted, which project's access ended, where the session went and why", () => {
    const ended: ClientGatewayServerMessage = { ...envelope, type: "server.project_access_ended", payload: { projectId: "project.1", currentProjectId: null, message: "No longer readable." } };
    expect(ended.type).toBe("server.project_access_ended");
    expectTypeOf<Extract<ClientGatewayServerMessage, { type: "server.project_access_ended" }>["payload"]>().toEqualTypeOf<{ projectId: string; currentProjectId: string | null; message: string }>();
  });

  it("names four frozen refusal codes under project_focus.", () => {
    expect(Object.isFrozen(CLIENT_GATEWAY_PROJECT_FOCUS_REFUSAL_CODES)).toBe(true);
    expect(CLIENT_GATEWAY_PROJECT_FOCUS_REFUSAL_CODES).toEqual({
      invalid: "project_focus.invalid",
      notPaired: "project_focus.not_paired",
      refused: "project_focus.refused",
      unavailable: "project_focus.unavailable"
    });
  });
});

describe("conversation push is additive", () => {
  const envelope = { id: "m1", protocolVersion: "0.1", timestamp: 1 } as const;

  it("says, unprompted, which chat changed and in which project, or null for a panel thread, and nothing it says", () => {
    const changed: ClientGatewayServerMessage = { ...envelope, type: "server.conversation_changed", payload: { conversationId: "conversation.1", projectId: "project.1" } };
    const panel: ClientGatewayServerMessage = { ...envelope, type: "server.conversation_changed", payload: { conversationId: "conversation.2", projectId: null } };
    expect([changed.type, panel.type]).toEqual(["server.conversation_changed", "server.conversation_changed"]);
    expectTypeOf<Extract<ClientGatewayServerMessage, { type: "server.conversation_changed" }>["payload"]>().toEqualTypeOf<ClientGatewayConversationChanged>();
    expectTypeOf<ClientGatewayConversationChanged>().toEqualTypeOf<{ conversationId: string; projectId: string | null }>();
  });
});
