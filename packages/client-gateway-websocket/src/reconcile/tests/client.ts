// One client's command reconciliation over a storage area, for the reconcile
// tests. Two clients are two reconciliations over one memory area, which is
// what a client's session storage is to a restarted worker; a new area is what
// a browser restart leaves. The domain's outcome builders are fakes: Core
// decides when they are used, never what they say.

import type { ClientGatewayActionResult, ClientGatewayCommandsForgotten } from "@fluxiq/contracts/client-gateway";
import type { JsonObject } from "@fluxiq/contracts/core";
import type { ClientGatewayStorageArea } from "../../storage-area/index.ts";
import {
  ClientGatewayCommandReconciliation,
  ClientGatewayInFlightRecordStore,
  ClientGatewaySeenCommandStore,
  type ClientGatewayCommandReconciliationDeps,
  type ClientGatewayInFlightRecord
} from "../index.ts";

export type ReconcileClientOptions = {
  queued?: readonly ClientGatewayActionResult[];
  seen?: boolean;
  /** Wire it as hosts did before the area's `durable` flag was removed, saying the area outlives the client. It must change nothing now. */
  legacyDurable?: boolean;
  /** The acknowledgement fails with this message, as a send that the socket refused. */
  acknowledgeFails?: string;
  /** Which acts commit; by default the fake domain's own rule, which reads nothing Core sent. */
  commits?: ClientGatewayCommandReconciliationDeps["commits"];
};

export function reconcileClient(area: ClientGatewayStorageArea, options: ReconcileClientOptions = {}) {
  const sent: ClientGatewayActionResult[] = [];
  const acknowledged: ClientGatewayCommandsForgotten[] = [];
  /** Results sent and acknowledgements, in the order they left: `result:<id>` or `ack`. */
  const order: string[] = [];
  const store = new ClientGatewayInFlightRecordStore(area);
  const seen = options.seen === false ? undefined : new ClientGatewaySeenCommandStore(area);
  const deps: ClientGatewayCommandReconciliationDeps = {
    store,
    ...(seen === undefined ? {} : { seen }),
    queuedResult: async (commandId) => options.queued?.find((result) => result.commandId === commandId),
    send: async (result) => {
      sent.push(result);
      order.push(`result:${result.commandId}`);
    },
    acknowledge: async (ack) => {
      if (options.acknowledgeFails !== undefined) throw new Error(options.acknowledgeFails);
      acknowledged.push(ack);
      order.push("ack");
    },
    commits: options.commits ?? ((actionType: string, parameters: JsonObject | undefined) => actionType === "demo.press" || parameters?.submit === true),
    interruptedResult: (record: ClientGatewayInFlightRecord, completedAt: number): ClientGatewayActionResult => ({
      commandId: record.commandId,
      status: record.committing ? "unknown" : "failed",
      startedAt: record.startedAt,
      completedAt,
      payload: { commandId: record.commandId, status: "interrupted" }
    }),
    notSeenResult: (commandId: string, at: number): ClientGatewayActionResult => ({
      commandId,
      status: "failed",
      startedAt: at,
      completedAt: at,
      payload: { commandId, status: "not_seen" }
    }),
    now: () => 500
  };
  const reconciliation = new ClientGatewayCommandReconciliation(options.legacyDurable === true ? Object.assign(deps, { durable: true }) : deps);
  return { reconciliation, store, seen, sent, acknowledged, order };
}

export const press = { commandId: "cmd-press", actionType: "demo.press", parameters: {} };
export const typing = { commandId: "cmd-type", actionType: "demo.type", parameters: { text: "2" } };

export function succeeded(commandId: string): ClientGatewayActionResult {
  return { commandId, status: "succeeded", startedAt: 100, completedAt: 200, payload: { commandId, status: "succeeded" } };
}
