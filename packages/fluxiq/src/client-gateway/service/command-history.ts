import type { ClientGatewayActionResultStatus, ClientGatewayCommandsForgotten, ClientGatewayReportedActionStatus } from "@fluxiq/contracts/client-gateway";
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
// How long a command is kept follows what may still come back for it, never a
// count or a timer:
//
//  - **Its route** (the session it went to, so its client can be asked about
//    it or hear it declared: `./command-reconcile/`) lasts exactly while the
//    command is open. Every open command is askable, however many there are.
//  - **Its late-result record** lasts while its client may still send a result
//    for it. A command whose answer Core took (closed as settled) is dropped
//    the moment it closes: a copy of that answer is only a repeat, and a repeat
//    is unknown. One Core gave up on (timed out, uncertain, closed) is kept
//    until one of these:
//      - its client acknowledges (`client.commands_forgotten`) the retirement
//        that named it, or a declaration that covered it, without naming it
//        among the commands it will still report;
//      - when it was named, its late result is filed (one result per command);
//      - its client has no session left in the session registry at all
//        (`./sessions.ts`, `onGone`), so nothing of it can answer.
//    A declaration covers the closed commands of its client as they stand when
//    it goes out; a command that closes later is covered by its own retirement.
//    The session a command first went to being dropped decides nothing: its
//    client may answer on any session it reconnected on. A client built
//    before the acknowledgement never sends one, and its commands are kept
//    while it is still known.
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
  /** Its client was sent the retirement naming it. */
  retired?: true;
  /** The sessions whose declaration covered it, while that session is still in the registry. */
  coveredBy?: Set<string>;
};

/** What became of a result for a command no caller awaits. */
export type ClientGatewayLateIntake =
  | { kind: "late"; late: ClientGatewayLateActionResult }
  | { kind: "foreign_client" }
  | { kind: "unknown_command" };

const ID_PATTERN = /^[A-Za-z0-9._:-]{1,200}$/u;

export class ClientGatewayCommandHistory {
  private readonly sent = new Map<string, Sent>();
  // The kept closed commands of each client, so a declaration, an
  // acknowledgement or a client's last session going never scans the rest.
  private readonly closedByClient = new Map<string, Set<string>>();
  // The kept commands each session's declaration covers.
  private readonly coveredBySession = new Map<string, Set<string>>();
  private readonly listeners = new Set<ClientGatewayLateActionResultListener>();
  private readonly clientKnown: (clientId: string) => boolean;

  /**
   * `clientKnown`: whether the session registry still holds any session of a
   * client, live or ended. Unset, every client counts as known. A command
   * that closes once its client has no session left is dropped as it closes,
   * since no later `sessionGone` will find it.
   */
  constructor(private readonly now: () => number, options: { clientKnown?: (clientId: string) => boolean } = {}) {
    this.clientKnown = options.clientKnown ?? (() => true);
  }

  /** Remembers a command as it is dispatched. An owner that is not a pair of plain ids is dropped. */
  opened(input: { commandId: string; sessionId: string; clientId: string; actionType: string; durable: boolean; owner?: ClientGatewayCommandOwnerRef | undefined }): void {
    const owner = readableOwner(input.owner);
    this.drop(input.commandId);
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
   * A retirement naming `commandId` is being sent to its client, so an
   * acknowledgement of it may drop the command. Marked before it goes out, so
   * an acknowledgement arriving before the send settles still finds the mark.
   * An open command is never retired.
   */
  retiring(commandId: string): void {
    const sent = this.sent.get(commandId);
    if (sent && sent.closedAs !== undefined) sent.retired = true;
  }

  /**
   * A declaration is going to `clientId` on `sessionId`: it covers every
   * command of that client closed by now, since it leaves them out. Marked as
   * it is built, in the turn it is sent, so a command closing afterwards is not
   * covered by it.
   */
  declared(clientId: string, sessionId: string): void {
    for (const commandId of this.closedByClient.get(clientId) ?? []) {
      const sent = this.sent.get(commandId);
      if (!sent) continue;
      (sent.coveredBy ??= new Set()).add(sessionId);
      let covered = this.coveredBySession.get(sessionId);
      if (!covered) this.coveredBySession.set(sessionId, covered = new Set());
      covered.add(commandId);
    }
  }

  /**
   * `clientId` acknowledged a retirement or a declaration
   * (`client.commands_forgotten`, read by `../command-reconcile/forgotten-reading.ts`).
   * Every closed command of that client the retirement named, or the
   * declaration covered, is dropped, apart from those it says it will still
   * report. All or nothing: when it names a command sent to another client,
   * nothing changes and the answer is false. An id this history no longer
   * holds is passed over; an open command or one never retired is kept.
   */
  forgotten(clientId: string, ack: ClientGatewayCommandsForgotten): boolean {
    const named = [...(ack.retired ?? []), ...ack.reporting];
    if (named.some((commandId) => this.foreign(commandId, clientId))) return false;
    const reporting = new Set(ack.reporting);
    const dropped = ack.retired !== undefined
      ? ack.retired.filter((commandId) => this.sent.get(commandId)?.retired === true)
      : [...(this.closedByClient.get(clientId) ?? [])].filter((commandId) => this.sent.get(commandId)?.coveredBy?.has(ack.declarationSessionId ?? "") === true);
    for (const commandId of dropped) if (!reporting.has(commandId)) this.drop(commandId);
    return true;
  }

  /** Whether this history holds `commandId` as sent to a client other than `clientId`. */
  private foreign(commandId: string, clientId: string): boolean {
    const sent = this.sent.get(commandId);
    return sent !== undefined && sent.clientId !== clientId;
  }

  /**
   * `sessionId`, a session of `clientId`, is gone for good. A declaration it
   * was sent can no longer be acknowledged, and every closed command of the
   * client is dropped when the client has no session left: nothing of it can
   * answer. The work is that of the session's own declarations and, when its
   * client is gone, that client's commands; no other client's is looked at.
   */
  sessionGone(sessionId: string, clientId: string): void {
    for (const commandId of [...(this.coveredBySession.get(sessionId) ?? [])]) this.sent.get(commandId)?.coveredBy?.delete(sessionId);
    this.coveredBySession.delete(sessionId);
    if (this.clientKnown(clientId)) return;
    for (const commandId of [...(this.closedByClient.get(clientId) ?? [])]) this.drop(commandId);
  }

  /**
   * Records how Core stopped waiting for a command. The first closure stands.
   * One whose answer Core took is dropped now, as is one whose client has no
   * session left; any other is kept for its late result.
   */
  closed(commandId: string, closedAs: ClientGatewayCommandClosure): void {
    const sent = this.sent.get(commandId);
    if (!sent || sent.closedAs) return;
    sent.closedAs = closedAs;
    sent.closedAt = this.now();
    if (closedAs === "settled" || !this.clientKnown(sent.clientId)) {
      this.sent.delete(commandId);
      return;
    }
    let closed = this.closedByClient.get(sent.clientId);
    if (!closed) this.closedByClient.set(sent.clientId, closed = new Set());
    closed.add(commandId);
  }

  /** Forgets a command and every index entry that points at it. */
  private drop(commandId: string): void {
    const sent = this.sent.get(commandId);
    if (!sent) return;
    this.sent.delete(commandId);
    const closed = this.closedByClient.get(sent.clientId);
    if (closed?.delete(commandId) && closed.size === 0) this.closedByClient.delete(sent.clientId);
    for (const sessionId of sent.coveredBy ?? []) {
      const covered = this.coveredBySession.get(sessionId);
      if (covered?.delete(commandId) && covered.size === 0) this.coveredBySession.delete(sessionId);
    }
  }

  /**
   * Reads a result for a command no caller awaits. A command still open here
   * but awaited by nobody is between its closure and the record of it, and
   * counts as uncertain. A closed command's late result is the one result it
   * has, so the command is dropped as that result is taken.
   */
  intake(sender: { sessionId: string; clientId: string }, reading: ClientGatewayActionResultReading): ClientGatewayLateIntake {
    const sent = this.sent.get(reading.result.commandId);
    if (!sent) return { kind: "unknown_command" };
    if (sent.clientId !== sender.clientId) return { kind: "foreign_client" };
    if (sent.closedAs !== undefined) this.drop(sent.commandId);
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
