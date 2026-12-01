import type { ClientGatewayActionResultStatus, ClientGatewayReportedActionStatus } from "@fluxiq/contracts/client-gateway";
import type { ClientGatewayActionResultReading } from "./action-result-reading.ts";

// The commands this gateway sent recently, so that a result arriving after Core
// stopped waiting for it is known for what it is: late.
//
// Core stops waiting for a command when its answer times out, when the session
// it went to disconnects (the durable path marks it uncertain), when the gateway
// closes, or when its result settles it. A client that lost its connection, or
// its background worker, answers afterwards: it re-sends a queued result, or
// reports a command it found still in flight as interrupted (browser contract
// B3). That answer is evidence about the run, never a fresh outcome: the caller
// already has the outcome it was given, and the run went on from it. So a late
// result resolves nothing and nobody's wait; it is handed to the listeners here,
// which put it on the run's evidence.
//
// Only an answer from the client the command was sent to counts, on whatever
// session it reconnected on.
//
// How long a command is kept follows what it is kept for, never a count:
//
//  - **Its route** (the session it went to, so its client can be asked about
//    it or hear it declared: `./command-reconcile/`) lasts exactly while the
//    command is open. Every open command is askable, however many there are.
//  - **Its late-result record** lasts while its client may still send a result
//    for it. A client that answers reconcile questions sends none once it has
//    been told the command is settled (`server.retire_commands`, or a
//    declaration that leaves it out), apart from the one answer that telling
//    can still draw on that same session: the report of a record it had left
//    in flight. So a command whose answer Core took is dropped when its client
//    is told; one Core gave up on (timed out, uncertain, closed) is kept until
//    the session it was told on is gone for good. A command its client was
//    never told about (it does not answer reconcile questions, or never came
//    back) is kept until the session it went to is gone for good. "Gone for
//    good" is the session registry dropping an ended session
//    (`./sessions.ts`, `onGone`).
//
// A result for a command no longer kept is simply unknown.

/** The run a command was sent for, when the dispatcher knew it. */
export type ClientGatewayCommandOwnerRef = { projectId: string; runId: string };

/** How Core had stopped waiting for a command when its late result came. */
export type ClientGatewayCommandClosure = "settled" | "timed_out" | "uncertain" | "closed";

/**
 * A result that arrived for a command Core no longer awaited. It names the
 * command and how it ended, never what the client said in words: no message,
 * payload or target, so no page data reaches the run's evidence through it.
 */
export type ClientGatewayLateActionResult = {
  commandId: string;
  actionType: string;
  owner?: ClientGatewayCommandOwnerRef;
  /** Whether the command went through the durable ledger (`gateway_command.v1`). */
  durable: boolean;
  closedAs: ClientGatewayCommandClosure;
  dispatchedAt: number;
  closedAt?: number;
  receivedAt: number;
  /** The status as Core reads it (`interrupted` read into `unknown` or `failed`). */
  status: ClientGatewayActionResultStatus;
  reportedStatus: ClientGatewayReportedActionStatus;
  interrupted: boolean;
  effect?: "unacted" | "ambiguous";
  /** The failure record's closed code, when the client sent a record that parses. */
  failureCode?: string;
  /** Whether the result came on the session the command was sent on, rather than a reconnected one. */
  sameSession: boolean;
};

export type ClientGatewayLateActionResultListener = (late: ClientGatewayLateActionResult) => void | Promise<void>;

type Sent = {
  commandId: string;
  sessionId: string;
  clientId: string;
  actionType: string;
  durable: boolean;
  owner?: ClientGatewayCommandOwnerRef;
  dispatchedAt: number;
  closedAs?: ClientGatewayCommandClosure;
  closedAt?: number;
  /** The session its client was told on that it is settled for good. */
  toldOn?: string;
};

/** What became of a result for a command no caller awaits. */
export type ClientGatewayLateIntake =
  | { kind: "late"; late: ClientGatewayLateActionResult }
  | { kind: "foreign_client" }
  | { kind: "unknown_command" };

const ID_PATTERN = /^[A-Za-z0-9._:-]{1,200}$/u;

export class ClientGatewayCommandHistory {
  private readonly sent = new Map<string, Sent>();
  private readonly listeners = new Set<ClientGatewayLateActionResultListener>();

  /**
   * `sessionKnown`: whether the session registry still holds a session. A
   * command that closes after the session it went to is gone for good is
   * dropped as it closes, since no later `sessionGone` will name that session.
   */
  constructor(private readonly now: () => number, private readonly sessionKnown: (sessionId: string) => boolean = () => true) {}

  /** Remembers a command as it is dispatched. An owner that is not a pair of plain ids is dropped. */
  opened(input: { commandId: string; sessionId: string; clientId: string; actionType: string; durable: boolean; owner?: ClientGatewayCommandOwnerRef | undefined }): void {
    const owner = readableOwner(input.owner);
    this.sent.delete(input.commandId);
    this.sent.set(input.commandId, {
      commandId: input.commandId,
      sessionId: input.sessionId,
      clientId: input.clientId,
      actionType: input.actionType.slice(0, 200),
      durable: input.durable,
      ...(owner ? { owner } : {}),
      dispatchedAt: this.now()
    });
  }

  /** Where an open command was sent, so its client can be asked what became of it; nothing once it is closed. */
  route(commandId: string): { sessionId: string; clientId: string } | undefined {
    const sent = this.sent.get(commandId);
    return sent && sent.closedAs === undefined ? { sessionId: sent.sessionId, clientId: sent.clientId } : undefined;
  }

  /**
   * The command's client was told on `sessionId` that it is settled for good.
   * One whose answer Core took is dropped now; any other is kept until that
   * session is gone for good. An open command is never told.
   */
  told(commandId: string, sessionId: string): void {
    const sent = this.sent.get(commandId);
    if (!sent || sent.closedAs === undefined) return;
    if (sent.closedAs === "settled") this.sent.delete(commandId);
    else sent.toldOn = sessionId;
  }

  /**
   * A declaration went to `clientId` on `sessionId`: every closed command of
   * that client not told yet is told now, since the declaration leaves it out.
   */
  declared(clientId: string, sessionId: string): void {
    for (const sent of [...this.sent.values()]) {
      if (sent.clientId === clientId && sent.closedAs !== undefined && sent.toldOn === undefined) this.told(sent.commandId, sessionId);
    }
  }

  /** `sessionId` is gone for good: every closed command whose client can only have answered on it is dropped. */
  sessionGone(sessionId: string): void {
    for (const sent of [...this.sent.values()]) {
      if (sent.closedAs !== undefined && (sent.toldOn ?? sent.sessionId) === sessionId) this.sent.delete(sent.commandId);
    }
  }

  /** Records how Core stopped waiting for a command. The first closure stands. */
  closed(commandId: string, closedAs: ClientGatewayCommandClosure): void {
    const sent = this.sent.get(commandId);
    if (!sent || sent.closedAs) return;
    sent.closedAs = closedAs;
    sent.closedAt = this.now();
    if (!this.sessionKnown(sent.sessionId)) this.sent.delete(commandId);
  }

  /**
   * Reads a result for a command no caller awaits. A command still open here
   * but awaited by nobody is between its closure and the record of it, and
   * counts as uncertain.
   */
  intake(sender: { sessionId: string; clientId: string }, reading: ClientGatewayActionResultReading): ClientGatewayLateIntake {
    const sent = this.sent.get(reading.result.commandId);
    if (!sent) return { kind: "unknown_command" };
    if (sent.clientId !== sender.clientId) return { kind: "foreign_client" };
    const failureCode = reading.result.failure && typeof reading.result.failure.code === "string" && ID_PATTERN.test(reading.result.failure.code) ? reading.result.failure.code : undefined;
    const late: ClientGatewayLateActionResult = {
      commandId: sent.commandId,
      actionType: sent.actionType,
      ...(sent.owner ? { owner: { ...sent.owner } } : {}),
      durable: sent.durable,
      closedAs: sent.closedAs ?? "uncertain",
      dispatchedAt: sent.dispatchedAt,
      ...(sent.closedAt !== undefined ? { closedAt: sent.closedAt } : {}),
      receivedAt: this.now(),
      status: reading.result.status,
      reportedStatus: reading.reportedStatus,
      interrupted: reading.interrupted,
      ...(reading.effect ? { effect: reading.effect } : {}),
      ...(failureCode ? { failureCode } : {}),
      sameSession: sent.sessionId === sender.sessionId
    };
    return { kind: "late", late };
  }

  onLate(listener: ClientGatewayLateActionResultListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Hands a late result to every listener. A listener's failure is returned, never thrown past the others. */
  async publish(late: ClientGatewayLateActionResult): Promise<unknown[]> {
    const results = await Promise.allSettled([...this.listeners].map(async (listener) => await listener(structuredClone(late))));
    return results.filter((result): result is PromiseRejectedResult => result.status === "rejected").map((result) => result.reason);
  }
}

function readableOwner(owner: ClientGatewayCommandOwnerRef | undefined): ClientGatewayCommandOwnerRef | undefined {
  if (!owner || typeof owner !== "object") return undefined;
  const { projectId, runId } = owner;
  return typeof projectId === "string" && ID_PATTERN.test(projectId) && typeof runId === "string" && ID_PATTERN.test(runId) ? { projectId, runId } : undefined;
}
