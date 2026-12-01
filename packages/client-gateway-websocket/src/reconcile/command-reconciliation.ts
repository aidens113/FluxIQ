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
//
// Retention. The answers kept to send again, the ids received and the ids
// answered `not_seen` are kept until Core retires them, however many there are
// and however long that takes; no count and no timer lets one go, because
// letting one go early is what would turn a later `unknown` into a wrong
// `not_seen`. On storage that does not outlive this client (`durable` false),
// what is kept begins when this client did, so `not_seen` is answered only for
// a command sent on a session this client held itself; for any other the
// answer is `unknown`, with whether its act can be lasting.
//
// Which acts commit and what an interrupted or never-received command is
// reported as are the domain's facts, handed in as dependencies.

import type { ClientGatewayActionResult, ClientGatewayReconcileAnswer, ClientGatewayReconcileRequest } from "@fluxiq/contracts/client-gateway";
import type { JsonObject } from "@fluxiq/contracts/core";
import { clientGatewayReconcileAnswer } from "./answer.ts";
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
   * The ids this client has received, kept past their records. Absent, a
   * command whose result this client no longer holds and whose record is gone
   * reads as never received.
   */
  readonly seen?: ClientGatewaySeenCommandStore;
  /**
   * Whether the storage behind `store` and `seen` outlives this client (a
   * restart finds it again). Absent or false, this client vouches that a
   * command never reached it only for one sent on a session it held itself.
   */
  readonly durable?: boolean;
  readonly now?: () => number;
};

/** How a repeated command id was answered: still running here, its result sent again, or refused as one answered `not_seen`. */
export type ClientGatewayRepeatAnswer = "running" | "resent" | "refused";

/** What Core said about the command it asks after, beyond its id. */
export type ClientGatewayReconcileQuestion = Omit<ClientGatewayReconcileRequest, "commandId">;

export class ClientGatewayCommandReconciliation {
  private readonly running = new Set<string>();
  private readonly recent = new Map<string, ClientGatewayActionResult>();
  private readonly disowned = new Set<string>();
  /** Ids Core retired while their command was still running here: their answer is not kept when it comes. */
  private readonly retiring = new Set<string>();
  /** The sessions this client held, so a client without durable storage knows which commands it would have seen. */
  private readonly sessions = new Set<string>();

  constructor(private readonly deps: ClientGatewayCommandReconciliationDeps) {}

  /** Records a command about to be carried out, before anything is sent on. Its parameters decide committing and are never kept. */
  async begin(command: { commandId: string; actionType: string; parameters?: JsonObject | undefined }, place?: ClientGatewayCommandPlace): Promise<void> {
    this.running.add(command.commandId);
    const record: ClientGatewayInFlightRecord = {
      commandId: command.commandId,
      actionType: command.actionType,
      committing: this.deps.commits(command.actionType, command.parameters),
      startedAt: this.now()
    };
    if (place !== undefined) record.place = { ...place };
    await this.deps.store.write(record);
    await this.deps.seen?.mark(command.commandId, record.startedAt, record.committing);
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
    this.remember(result);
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
  }

  /**
   * A session this client holds is ready. A client whose storage does not
   * outlive it vouches that a command never reached it only for one sent on
   * such a session.
   */
  sessionReady(sessionId: string): void {
    this.sessions.add(sessionId);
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
    const kept = running ? undefined : this.recent.get(commandId) ?? await this.deps.queuedResult(commandId);
    const record = running || kept !== undefined ? undefined : await this.deps.store.read(commandId);
    const seen = running || kept !== undefined || record !== undefined ? undefined : await this.deps.seen?.read(commandId);
    const lasting = record?.committing ?? seen?.committing ?? (record === undefined && seen === undefined ? this.lastingOf(question) : undefined);
    // A command that arrived during the reads above is running now, and is answered so.
    const answer = clientGatewayReconcileAnswer(commandId, {
      running: running || this.running.has(commandId),
      result: kept,
      recordLeft: record !== undefined,
      seen: running || kept !== undefined || seen !== undefined,
      reachesBack: this.reachesBack(question),
      lasting
    });
    if (answer.state === "not_seen") this.disown(commandId);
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
    for (const commandId of new Set(commandIds)) {
      this.recent.delete(commandId);
      this.disowned.delete(commandId);
      await this.deps.seen?.forget(commandId);
      if (this.running.has(commandId)) {
        this.retiring.add(commandId);
        continue;
      }
      const left = await this.deps.store.read(commandId);
      if (left === undefined) continue;
      await this.deps.send(this.deps.interruptedResult(left, this.now()));
      await this.deps.store.remove(commandId);
    }
  }

  /** Reports every record no running command owns -- a command an earlier worker lost -- and clears it. */
  async reportLeftovers(): Promise<number> {
    const leftovers = (await this.deps.store.all()).filter((record) => !this.running.has(record.commandId));
    for (const record of leftovers) await this.reportInterrupted(record);
    return leftovers.length;
  }

  private async answerFromKept(commandId: string): Promise<boolean> {
    const recent = this.recent.get(commandId);
    if (recent !== undefined) {
      await this.deps.send(recent);
      return true;
    }
    const left = await this.deps.store.read(commandId);
    if (left !== undefined) {
      await this.reportInterrupted(left);
      return true;
    }
    const queued = await this.deps.queuedResult(commandId);
    if (queued === undefined) return false;
    this.remember(queued);
    await this.deps.send(queued);
    return true;
  }

  /** Whether what this client keeps reaches back to when the asked command was sent. */
  private reachesBack(question: ClientGatewayReconcileQuestion): boolean {
    if (this.deps.durable === true) return true;
    return question.sessionId !== undefined && this.sessions.has(question.sessionId);
  }

  /** Whether the act Core names can be lasting, by the domain's own rule; unknown when Core named no act. */
  private lastingOf(question: ClientGatewayReconcileQuestion): boolean | undefined {
    if (typeof question.actionType !== "string") return undefined;
    return this.deps.commits(question.actionType, question.parameters);
  }

  private disown(commandId: string): void {
    this.disowned.add(commandId);
  }

  private async reportInterrupted(record: ClientGatewayInFlightRecord): Promise<void> {
    const result = this.deps.interruptedResult(record, this.now());
    this.remember(result);
    await this.deps.send(result);
    await this.deps.store.remove(record.commandId);
  }

  /** Keeps a result to answer a repeat or Core's question, until Core retires its id; one Core already retired is not kept. */
  private remember(result: ClientGatewayActionResult): void {
    if (this.retiring.delete(result.commandId)) {
      this.recent.delete(result.commandId);
      return;
    }
    this.recent.set(result.commandId, result);
  }

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }
}
