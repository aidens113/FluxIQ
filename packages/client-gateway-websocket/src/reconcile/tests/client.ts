// One client's command reconciliation over a storage area, for the reconcile
// tests. Two clients are two reconciliations over one memory area, which is
// what a client's session storage is to a restarted worker; a new area is what
// a browser restart leaves. The domain's outcome builders are fakes: Core
// decides when they are used, never what they say.

import type { ClientGatewayActionResult } from "@fluxiq/contracts/client-gateway";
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
};

export function reconcileClient(area: ClientGatewayStorageArea, options: ReconcileClientOptions = {}) {
  const sent: ClientGatewayActionResult[] = [];
  const store = new ClientGatewayInFlightRecordStore(area);
  const seen = options.seen === false ? undefined : new ClientGatewaySeenCommandStore(area);
  const deps: ClientGatewayCommandReconciliationDeps = {
    store,
    ...(seen === undefined ? {} : { seen }),
    queuedResult: async (commandId) => options.queued?.find((result) => result.commandId === commandId),
    send: async (result) => {
      sent.push(result);
    },
    commits: (actionType: string, parameters: JsonObject | undefined) => actionType === "demo.press" || parameters?.submit === true,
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
  return { reconciliation, store, seen, sent };
}

export const press = { commandId: "cmd-press", actionType: "demo.press", parameters: {} };
export const typing = { commandId: "cmd-type", actionType: "demo.type", parameters: { text: "2" } };

export function succeeded(commandId: string): ClientGatewayActionResult {
  return { commandId, status: "succeeded", startedAt: 100, completedAt: 200, payload: { commandId, status: "succeeded" } };
}
