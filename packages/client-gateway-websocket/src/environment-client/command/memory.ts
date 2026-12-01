// What an environment client keeps of the commands it receives, so that one
// command id is carried out at most once, across reconnects included, and
// Core asking what became of a command (`server.reconcile_command`, Core C8)
// is answered from what was kept and never by acting. It is Core's command
// reconciliation (`../../reconcile/`), as every other client uses it, over the
// host's storage area, with this client's facts handed in.
//
// Retention is the reconciliation's own: a record lives from the moment a
// command is taken until its answer is sent or queued; the answers kept to send
// again, the ids received and the ids answered `not_seen` live until Core
// retires them (`server.retire_commands`), with no count and no timer. Storage
// the host marks `durable` lets a restarted client still vouch for what it
// received before; without it (the default memory area) the client vouches
// only for sessions it held itself, and answers `unknown` for anything older.

import type { ClientGatewayActionResult, ClientGatewayReconcileAnswer } from "@fluxiq/contracts/client-gateway";
import type { JsonObject } from "@fluxiq/contracts/core";
import type { Environment } from "@fluxiq/contracts/environment-nodes";
import { ClientGatewayCommandReconciliation, ClientGatewayInFlightRecordStore, ClientGatewaySeenCommandStore, type ClientGatewayReconcileQuestion } from "../../reconcile/index.ts";
import type { ClientGatewayStorageArea } from "../../storage-area/index.ts";
import { environmentAnswerNotKeptResult, environmentInterruptedResult, environmentNotSeenResult } from "./result/index.ts";
import { environmentCommandCommits } from "./commits.ts";

export type EnvironmentCommandMemoryDeps = {
  /** Where records and received ids are kept; one marked `durable` lets a restarted client report a command it lost and vouch for what it received. */
  readonly area: ClientGatewayStorageArea;
  /** The prefix this client's keys live under in `area`. */
  readonly keyPrefix: string;
  /** The result the offline queue holds for a command id, when it holds one. */
  readonly queuedResult: (commandId: string) => Promise<ClientGatewayActionResult | undefined>;
  /** Sends a result as `client.action_result`, or queues it while the socket is down. */
  readonly send: (result: ClientGatewayActionResult) => Promise<void>;
  readonly now?: () => number;
};

export class EnvironmentCommandMemory {
  private readonly reconciliation: ClientGatewayCommandReconciliation;
  private readonly seen: ClientGatewaySeenCommandStore;

  constructor(environment: Environment, private readonly deps: EnvironmentCommandMemoryDeps) {
    this.seen = new ClientGatewaySeenCommandStore(deps.area, { keyPrefix: `${deps.keyPrefix}commandSeen.` });
    this.reconciliation = new ClientGatewayCommandReconciliation({
      store: new ClientGatewayInFlightRecordStore(deps.area, { keyPrefix: `${deps.keyPrefix}inFlight.` }),
      seen: this.seen,
      durable: deps.area.durable === true,
      queuedResult: deps.queuedResult,
      send: deps.send,
      commits: (actionType) => environmentCommandCommits(environment, actionType),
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

  /** Records a command about to be carried out. Its parameters are never kept. */
  async begin(command: { commandId: string; actionType: string; parameters?: JsonObject | undefined }): Promise<void> {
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

  /** A session this client holds is ready: a command sent on it would have been seen here. */
  sessionReady(sessionId: string): void {
    this.reconciliation.sessionReady(sessionId);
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
