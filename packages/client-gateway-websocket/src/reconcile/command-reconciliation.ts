// In-flight command reconciliation, the client's half of Core C8: a committing
// act in flight when the client's worker restarts or the socket drops must
// never read as "did not happen", and must never be made twice blindly.
//
// Duties, each on one moment of a command's life:
//
//  - **Before it is carried out**, a record is written (`begin`), refined with
//    where it was sent (`placed`), and cleared when its result is sent or
//    queued (`settled`).
//  - **After the next `session_ready`**, a record no running command of this
//    client owns is a command an earlier worker lost. It is reported as the
//    domain's interrupted result (`interruptedResult`) and cleared
//    (`reportLeftovers`).
//  - **A command id that comes again** is answered with what this client
//    already has for it instead of acting again (`answerRepeat`): nothing while
//    it is still running, since its own result will answer; the result just
//    sent; the result still waiting in the offline queue; or, for a record an
//    earlier worker left, the interrupted result.
//  - **Core asking what became of a command** whose answer never reached it
//    (`server.reconcile_command`) is answered from the same knowledge, and
//    never by acting (`reconcile`). An id answered `not_seen` is refused from
//    then on (`notSeenResult`), so a copy still on its way can never act after
//    Core has made the act again.
//  - **Core retiring commands** (`server.retire_commands`, `retire`): they are
//    settled for good, so exactly those ids are forgotten.
//  - **Core declaring what it may still ask about** when a session becomes
//    ready (`server.outstanding_commands`, `declared`): what is kept from
//    before that session and not named is forgotten (`./declaration.ts`).
//
// How far back it vouches. Each session this client holds is recorded in the
// same storage area as the ids it received (`sessionReady`). `not_seen` is
// answered only for a command sent on a session that area recorded: every id
// received on it was marked there, so no mark means it never came. For any
// other command, and on an area the browser emptied or that is new, the answer
// is `unknown`, with whether its act can be lasting.
//
// Retention. The answers kept to send again, the ids received, the ids
// answered `not_seen` and the session records are kept until Core retires
// them or declares it will never ask about them, however many there are and
// however long that takes; no count and no timer lets one go, because letting
// one go early is what would turn a later `unknown` into a wrong `not_seen`.
// Retirements and declarations are applied one at a time, in the order they
// came, so neither undoes the other and a record left in flight is reported
// once.
//
// Which acts commit and what an interrupted or never-received command is
// reported as are the domain's facts, handed in as dependencies.

import type { ClientGatewayActionResult, ClientGatewayOutstandingCommands, ClientGatewayReconcileAnswer, ClientGatewayReconcileRequest } from "@fluxiq/contracts/client-gateway";
import type { JsonObject } from "@fluxiq/contracts/core";
import { clientGatewayReconcileAnswer } from "./answer.ts";
import { clientGatewayUndeclared, type ClientGatewayUndeclared } from "./declaration.ts";
import { ClientGatewayHeldSessions } from "./held-sessions.ts";
import type { ClientGatewayInFlightRecordStore } from "./record-store.ts";
import type { ClientGatewaySeenCommandStore } from "./seen-store.ts";
import type { ClientGatewayCommandPlace, ClientGatewayInFlightRecord } from "./types.ts";

export type ClientGatewayCommandReconciliationDeps = {
  readonly store: ClientGatewayInFlightRecordStore;
  /** The result the offline queue holds for this command id, when it holds one. */
  readonly queuedResult: (commandId: string) => Promise<ClientGatewayActionResult | undefined>;
  /** Sends a result as `client.action_result`, or queues it while the socket is down. */
  readonly send: (result: ClientGatewayActionResult) => Promise<void>;
  /** Whether making this action is a committing act, in the domain's words. */
  readonly commits: (actionType: string, parameters: JsonObject | undefined) => boolean;
  /** The result reported for a command lost in flight, from its record. */
  readonly interruptedResult: (record: ClientGatewayInFlightRecord, completedAt: number) => ClientGatewayActionResult;
  /** The result a late copy of a command answered `not_seen` is refused with: it did not run, and never will. */
  readonly notSeenResult: (commandId: string, at: number) => ClientGatewayActionResult;
  /**
   * The ids this client has received and the sessions it held, kept past
   * their records, over the same storage area as `store`. Absent, a command
   * whose result this client no longer holds and whose record is gone reads
   * as never received, and no command is ever answered `not_seen`.
   */
  readonly seen?: ClientGatewaySeenCommandStore;
  readonly now?: () => number;
};

/** How a repeated command id was answered: still running here, its result sent again, or refused as one answered `not_seen`. */
export type ClientGatewayRepeatAnswer = "running" | "resent" | "refused";

/** What Core said about the command it asks after, beyond its id. */
export type ClientGatewayReconcileQuestion = Omit<ClientGatewayReconcileRequest, "commandId">;

/** A result kept to send again, with the session its command came on when known. */
type KeptAnswer = { result: ClientGatewayActionResult; sessionId: string | undefined };

export class ClientGatewayCommandReconciliation {
  private readonly running = new Set<string>();
  private readonly recent = new Map<string, KeptAnswer>();
  /** Ids answered `not_seen`, with the session Core named for each. */
  private readonly disowned = new Map<string, string | undefined>();
  /** Ids Core retired while their command was still running here: their answer is not kept when it comes. */
  private readonly retiring = new Set<string>();
  /** The session each command begun here came on, until it settles. */
  private readonly sessionOf = new Map<string, string>();
  private readonly held = new ClientGatewayHeldSessions();
  /** The write of each open session's record, so a question about that session waits for it. */
  private readonly recording = new Map<string, Promise<void>>();
  /**
   * Sessions on which a command could not be recorded before it was carried
   * out: never vouched for again in this process, and their stored record is
   * removed. Kept until a declaration lets the session go.
   */
  private readonly unvouched = new Set<string>();
  /** Retirements and declarations, applied one at a time in the order they came. */
  private applying: Promise<void> = Promise.resolve();

  constructor(private readonly deps: ClientGatewayCommandReconciliationDeps) {}

  /**
   * Records a command about to be carried out, before anything is sent on,
   * with the session it came on. Its parameters decide committing and are
   * never kept.
   */
  async begin(command: { commandId: string; actionType: string; parameters?: JsonObject | undefined; sessionId?: string | undefined }, place?: ClientGatewayCommandPlace): Promise<void> {
    this.running.add(command.commandId);
    const record: ClientGatewayInFlightRecord = {
      commandId: command.commandId,
      actionType: command.actionType,
      committing: this.deps.commits(command.actionType, command.parameters),
      startedAt: this.now()
    };
    if (place !== undefined) record.place = { ...place };
    if (command.sessionId !== undefined) {
      record.sessionId = command.sessionId;
      this.sessionOf.set(command.commandId, command.sessionId);
    }
    try {
      await this.deps.store.write(record);
      await this.deps.seen?.mark(command.commandId, record.startedAt, record.committing, command.sessionId);
    } catch (error) {
      // The host may still carry the command out, so its session is no longer vouched for: no mark could then mean it ran.
      if (command.sessionId !== undefined) await this.stopVouching(command.sessionId);
      else await this.stopVouchingForAny();
      throw error;
    }
  }

  /** Names where the command is being sent, just before it is; the place replaces any named before. */
  async placed(commandId: string, place: ClientGatewayCommandPlace): Promise<void> {
    const record = await this.deps.store.read(commandId);
    if (record === undefined) return;
    await this.deps.store.write({ ...record, place: { ...place } });
  }

  /** The command's result was sent or queued: its record is cleared, and the result remembered for a repeat unless Core already retired it. */
  async settled(result: ClientGatewayActionResult): Promise<void> {
    const retired = this.retiring.has(result.commandId);
    this.remember(result, this.sessionOf.get(result.commandId));
    this.sessionOf.delete(result.commandId);
    this.running.delete(result.commandId);
    await this.deps.store.remove(result.commandId);
    if (retired) await this.deps.seen?.forget(result.commandId);
  }

  /**
   * The command stopped running here without a result (its handler threw). Its
   * record stays: nothing answered it, so a repeat, or the next worker, reports
   * it as interrupted rather than acting again.
   */
  release(commandId: string): void {
    this.running.delete(commandId);
    this.sessionOf.delete(commandId);
  }

  /**
   * A session this client holds is ready. It is recorded in the storage area
   * the received ids are kept in, one key per session, so a command sent on it
   * with no mark there is one this client never received; and it is open in
   * this process until `sessionEnded`. Called again for an open session, it
   * writes nothing more.
   */
  sessionReady(sessionId: string): Promise<void> {
    if (this.unvouched.has(sessionId)) {
      this.held.ready(sessionId);
      return Promise.resolve();
    }
    const recorded = this.recording.get(sessionId);
    if (!this.held.ready(sessionId) && recorded !== undefined) return recorded;
    const write = (async () => {
      await this.deps.seen?.markSession(sessionId, this.now());
    })();
    this.recording.set(sessionId, write);
    // A write that failed is tried again by the next call; until one lands, nothing on this session is vouched for.
    write.catch(() => {
      if (this.recording.get(sessionId) === write) this.recording.delete(sessionId);
    });
    return write;
  }

  /** The session this client held has closed. Its record stays in storage until a declaration lets it go. */
  sessionEnded(sessionId: string): void {
    this.held.ended(sessionId);
    this.recording.delete(sessionId);
  }

  /**
   * Answers a command id this client already has an answer for; `undefined`
   * means it is new and may run. A new id is claimed as running before the
   * first wait, so Core asking about it meanwhile hears `running`, never
   * `not_seen`.
   */
  async answerRepeat(commandId: string): Promise<ClientGatewayRepeatAnswer | undefined> {
    if (this.disowned.has(commandId)) {
      await this.deps.send(this.deps.notSeenResult(commandId, this.now()));
      return "refused";
    }
    if (this.running.has(commandId)) return "running";
    this.running.add(commandId);
    const answered = await this.answerFromKept(commandId);
    if (answered) this.running.delete(commandId);
    return answered ? "resent" : undefined;
  }

  /**
   * What became of a command, for Core (`server.reconcile_command`), from what
   * this client kept and never by running anything. A `not_seen` id is refused
   * from then on. `question` is what Core said of the command: the session it
   * went to and the act, for a client that kept nothing of it.
   */
  async reconcile(commandId: string, question: ClientGatewayReconcileQuestion = {}): Promise<ClientGatewayReconcileAnswer> {
    if (this.disowned.has(commandId)) return clientGatewayReconcileAnswer(commandId, { running: false, recordLeft: false, seen: false });
    const running = this.running.has(commandId);
    const kept = running ? undefined : this.recent.get(commandId)?.result ?? await this.deps.queuedResult(commandId);
    const record = running || kept !== undefined ? undefined : await this.deps.store.read(commandId);
    const seen = running || kept !== undefined || record !== undefined ? undefined : await this.deps.seen?.read(commandId);
    const lasting = record?.committing ?? seen?.committing ?? (record === undefined && seen === undefined ? this.lastingOf(question) : undefined);
    const reachesBack = await this.reachesBack(question);
    // A command that arrived during the reads above is running now, and is answered so.
    const answer = clientGatewayReconcileAnswer(commandId, {
      running: running || this.running.has(commandId),
      result: kept,
      recordLeft: record !== undefined,
      seen: running || kept !== undefined || seen !== undefined,
      reachesBack,
      lasting
    });
    if (answer.state === "not_seen") this.disowned.set(commandId, question.sessionId);
    return answer;
  }

  /**
   * Core retired these commands: settled for good, never asked about or sent
   * again. Exactly these ids are forgotten: the answer kept for each, the mark
   * that it was received, and a `not_seen` refusal. One still running keeps
   * nothing once it settles. A record an earlier worker left for one is
   * reported as interrupted once, so Core's evidence hears of it, and cleared.
   */
  async retire(commandIds: readonly string[]): Promise<void> {
    await this.inTurn(async () => {
      for (const commandId of new Set(commandIds)) await this.retireOne(commandId);
    });
  }

  /**
   * Core declared every earlier command it may still ask about, as the
   * session `declaration.sessionId` became ready (`server.outstanding_commands`).
   * Everything kept from before that session that it does not name is
   * forgotten: kept answers, received marks, `not_seen` refusals and session
   * records. A record left in flight is reported as interrupted before it
   * goes. Nothing received on the declaring session, on a session open when it
   * became ready, or on one ready since is touched, nor a command running
   * here. The declaring session is recorded first if it was not yet.
   */
  async declared(declaration: ClientGatewayOutstandingCommands): Promise<void> {
    await this.sessionReady(declaration.sessionId);
    await this.inTurn(async () => {
      await this.forgetUndeclared(clientGatewayUndeclared(declaration, this.held.spared(declaration.sessionId), this.running));
    });
  }

  /**
   * Reports every record no running command owns -- a command an earlier
   * worker lost -- and clears it. It takes its turn with retirements and
   * declarations, so a record one of them also reports is reported once.
   */
  async reportLeftovers(): Promise<number> {
    let reported = 0;
    await this.inTurn(async () => {
      const leftovers = (await this.deps.store.all()).filter((record) => !this.running.has(record.commandId));
      for (const record of leftovers) await this.reportInterrupted(record);
      reported = leftovers.length;
    });
    return reported;
  }

  private async retireOne(commandId: string): Promise<void> {
    this.recent.delete(commandId);
    this.disowned.delete(commandId);
    await this.deps.seen?.forget(commandId);
    if (this.running.has(commandId)) {
      this.retiring.add(commandId);
      return;
    }
    const left = await this.deps.store.read(commandId);
    if (left === undefined) return;
    await this.deps.send(this.deps.interruptedResult(left, this.now()));
    await this.deps.store.remove(commandId);
  }

  /**
   * Session records go first: once one is gone, nothing on that session is
   * vouched for, so a question asked while the rest is being forgotten is
   * answered `unknown`, never a wrong `not_seen`. Each test reads `running`
   * as it stands, so a command that arrives meanwhile is kept.
   */
  private async forgetUndeclared(undeclared: ClientGatewayUndeclared): Promise<void> {
    const seen = this.deps.seen;
    if (seen !== undefined) {
      for (const sessionId of await seen.sessions()) {
        if (undeclared.session(sessionId)) await seen.forgetSession(sessionId);
      }
    }
    for (const sessionId of this.unvouched) {
      if (undeclared.session(sessionId)) this.unvouched.delete(sessionId);
    }
    if (seen !== undefined) {
      for (const mark of await seen.all()) {
        if (undeclared.command(mark.commandId, mark.sessionId)) await seen.forget(mark.commandId);
      }
    }
    for (const [commandId, kept] of this.recent) {
      if (undeclared.command(commandId, kept.sessionId)) this.recent.delete(commandId);
    }
    for (const [commandId, sessionId] of this.disowned) {
      if (undeclared.command(commandId, sessionId)) this.disowned.delete(commandId);
    }
    for (const record of await this.deps.store.all()) {
      if (!undeclared.command(record.commandId, record.sessionId)) continue;
      await this.deps.send(this.deps.interruptedResult(record, this.now()));
      await this.deps.store.remove(record.commandId);
    }
  }

  private async answerFromKept(commandId: string): Promise<boolean> {
    const recent = this.recent.get(commandId);
    if (recent !== undefined) {
      await this.deps.send(recent.result);
      return true;
    }
    const left = await this.deps.store.read(commandId);
    if (left !== undefined) {
      await this.reportInterrupted(left);
      return true;
    }
    const queued = await this.deps.queuedResult(commandId);
    if (queued === undefined) return false;
    this.remember(queued, undefined);
    await this.deps.send(queued);
    return true;
  }

  /** Whether what this client keeps reaches back to when the asked command was sent: a session its storage recorded. */
  private async reachesBack(question: ClientGatewayReconcileQuestion): Promise<boolean> {
    const { sessionId } = question;
    if (sessionId === undefined || this.deps.seen === undefined || this.unvouched.has(sessionId)) return false;
    await this.recording.get(sessionId)?.then(
      () => undefined,
      /* best-effort: only waits for the write; its failure went to whoever recorded the session, and the read below tells whether it landed */ () => undefined
    );
    return await this.deps.seen.hasSession(sessionId);
  }

  /**
   * A command on `sessionId` may run unrecorded, so nothing on that session is
   * vouched for from now on: in this process at once, and after a restart once
   * its stored record is gone.
   */
  private async stopVouching(sessionId: string): Promise<void> {
    this.unvouched.add(sessionId);
    await this.deps.seen?.forgetSession(sessionId).catch(
      /* best-effort: this process already refuses to vouch for the session; the failed write that brought us here goes to the host */ () => undefined
    );
  }

  /**
   * A command that named no session could not be recorded: it came on a
   * session open here now or on one this area recorded, so none of them is
   * vouched for. The open ones stop at once; the recorded ones once they can
   * be listed.
   */
  private async stopVouchingForAny(): Promise<void> {
    for (const sessionId of this.held.openSessions()) await this.stopVouching(sessionId);
    const seen = this.deps.seen;
    if (seen === undefined) return;
    await seen.sessions().then(async (sessionIds) => {
      for (const sessionId of sessionIds) await this.stopVouching(sessionId);
    }).catch(
      /* best-effort: the failed write that brought us here goes to the host; the open sessions already stopped */ () => undefined
    );
  }

  /** Whether the act Core names can be lasting, by the domain's own rule; unknown when Core named no act. */
  private lastingOf(question: ClientGatewayReconcileQuestion): boolean | undefined {
    if (typeof question.actionType !== "string") return undefined;
    return this.deps.commits(question.actionType, question.parameters);
  }

  private async reportInterrupted(record: ClientGatewayInFlightRecord): Promise<void> {
    const result = this.deps.interruptedResult(record, this.now());
    this.remember(result, record.sessionId);
    await this.deps.send(result);
    await this.deps.store.remove(record.commandId);
  }

  /** Keeps a result to answer a repeat or Core's question, until Core retires or stops declaring its id; one Core already retired is not kept. */
  private remember(result: ClientGatewayActionResult, sessionId: string | undefined): void {
    if (this.retiring.delete(result.commandId)) {
      this.recent.delete(result.commandId);
      return;
    }
    this.recent.set(result.commandId, { result, sessionId });
  }

  /** Runs one retirement or declaration once every one before it has finished, whether that failed or not. */
  private async inTurn(task: () => Promise<void>): Promise<void> {
    const turn = this.applying.then(task, task);
    this.applying = turn.then(() => undefined, () => undefined);
    await turn;
  }

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }
}
