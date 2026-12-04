// What an environment client keeps of the commands it receives, so that one
// command id is carried out at most once, across reconnects included, and
// Core asking what became of a command (`server.reconcile_command`, Core C8)
// is answered from what was kept and never by acting. It is Core's command
// reconciliation (`../../reconcile/`), as every other client uses it, over the
// host's storage area, with this client's facts handed in.
//
// Retention is the reconciliation's own: a record lives from the moment a
// command is taken until its answer is sent or queued; the answers kept to send
// again, the ids received, the ids answered `not_seen` and the sessions held
// live until Core retires them (`server.retire_commands`) or declares it will
// never ask about them (`server.outstanding_commands`), with no count and no
// timer, and the session records while anything needs them. The client vouches
// that a command never reached it only for one sent on a session its storage
// recorded; for anything older, or after its storage was emptied, it answers
// `unknown`. Each retirement and declaration applied is acknowledged.

import type { ClientGatewayActionResult, ClientGatewayCommandsForgotten, ClientGatewayOutstandingCommands, ClientGatewayReconcileAnswer } from "@fluxiq/contracts/client-gateway";
import type { JsonObject } from "@fluxiq/contracts/core";
import { ClientGatewayCommandReconciliation, ClientGatewayInFlightRecordStore, ClientGatewaySeenCommandStore, type ClientGatewayReconcileQuestion } from "../../reconcile/index.ts";
import type { ClientGatewayStorageArea } from "../../storage-area/index.ts";
import { environmentAnswerNotKeptResult, environmentInterruptedResult, environmentNotSeenResult } from "./result/index.ts";

export type EnvironmentCommandMemoryDeps = {
  /** Where records, received ids and the sessions held are kept; one that outlives the process lets a restarted client report a command it lost and vouch for what it received. */
  readonly area: ClientGatewayStorageArea;
  /** The prefix this client's keys live under in `area`. */
  readonly keyPrefix: string;
  /** The result the offline queue holds for a command id, when it holds one. */
  readonly queuedResult: (commandId: string) => Promise<ClientGatewayActionResult | undefined>;
  /** Sends a result as `client.action_result`, or queues it while the socket is down. */
  readonly send: (result: ClientGatewayActionResult) => Promise<void>;
  /** Sends `client.commands_forgotten` once a retirement or declaration is applied. */
  readonly acknowledge: (ack: ClientGatewayCommandsForgotten) => Promise<void>;
  readonly now?: () => number;
};

export class EnvironmentCommandMemory {
  private readonly reconciliation: ClientGatewayCommandReconciliation;
  private readonly seen: ClientGatewaySeenCommandStore;

  constructor(private readonly deps: EnvironmentCommandMemoryDeps) {
    this.seen = new ClientGatewaySeenCommandStore(deps.area, { keyPrefix: `${deps.keyPrefix}commandSeen.`, sessionKeyPrefix: `${deps.keyPrefix}sessionHeld.` });
    this.reconciliation = new ClientGatewayCommandReconciliation({
      store: new ClientGatewayInFlightRecordStore(deps.area, { keyPrefix: `${deps.keyPrefix}inFlight.` }),
      seen: this.seen,
      queuedResult: deps.queuedResult,
      send: deps.send,
      acknowledge: deps.acknowledge,
      // What Core sent with the command, and nothing decided here.
      commits: (_actionType, _parameters, lasting) => lasting,
      interruptedResult: environmentInterruptedResult,
      notSeenResult: environmentNotSeenResult,
      ...(deps.now === undefined ? {} : { now: deps.now })
    });
  }

  /**
   * Answers a command id this client already had, from what it kept: still
   * running (its own result will answer), its answer sent again, a record left
   * without an answer reported as interrupted, a refused late copy, or an id
   * received whose answer is no longer held (after a restart) reported by
   * `environmentAnswerNotKeptResult`. `true` when it was answered so; `false`
   * when the id is new, and it is then claimed as running and must be
   * `begin`-ed and `release`-d.
   */
  async answered(commandId: string): Promise<boolean> {
    if (await this.reconciliation.answerRepeat(commandId) !== undefined) return true;
    try {
      const seen = await this.seen.read(commandId);
      if (seen === undefined) return false;
      const result = environmentAnswerNotKeptResult(commandId, this.now(), seen.committing);
      await this.deps.send(result);
      await this.reconciliation.settled(result);
      return true;
    } catch (error) {
      this.reconciliation.release(commandId);
      throw error;
    }
  }

  /**
   * Records a command about to be carried out, with the session it came on and
   * whether Core sent it as one that can last: its received mark, then its
   * in-flight record. Every later answer about the command is read from them. It throws
   * `ClientGatewayRecordNotKeptError` when either could not be kept, and the
   * command is then carried out only when its act cannot last
   * (`clientGatewayMayActUnrecorded`). Its parameters are never kept.
   */
  async begin(command: { commandId: string; actionType: string; parameters?: JsonObject | undefined; lasting: boolean; sessionId?: string | undefined }): Promise<void> {
    await this.reconciliation.begin(command);
  }

  /** The command's result was sent or queued: its record is cleared and the result kept to answer a repeat, until Core retires it. */
  async settled(result: ClientGatewayActionResult): Promise<void> {
    await this.reconciliation.settled(result);
  }

  /** The command stopped running here; a record without a result stays, to be reported as interrupted. */
  release(commandId: string): void {
    this.reconciliation.release(commandId);
  }

  /** A session this client holds is ready: it is recorded, so a command sent on it would have been marked here. */
  async sessionReady(sessionId: string): Promise<void> {
    await this.reconciliation.sessionReady(sessionId);
  }

  /** The session this client held has closed. */
  sessionEnded(sessionId: string): void {
    this.reconciliation.sessionEnded(sessionId);
  }

  /** Core declared every earlier command it may still ask about: what is kept from before and not named is forgotten, when the declaring session is open here. */
  async declared(declaration: ClientGatewayOutstandingCommands): Promise<void> {
    await this.reconciliation.declared(declaration);
  }

  /** What became of a command, for Core, from what was kept and never by acting. */
  async reconcile(commandId: string, question: ClientGatewayReconcileQuestion = {}): Promise<ClientGatewayReconcileAnswer> {
    return await this.reconciliation.reconcile(commandId, question);
  }

  /** Core retired these commands: exactly these ids are forgotten. */
  async retire(commandIds: readonly string[]): Promise<void> {
    await this.reconciliation.retire(commandIds);
  }

  /** Reports every record no running command owns (a command lost in flight) and clears it. */
  async reportLeftovers(): Promise<number> {
    return await this.reconciliation.reportLeftovers();
  }

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }
}
