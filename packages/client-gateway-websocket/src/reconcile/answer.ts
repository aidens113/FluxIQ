// A client's answer to Core asking what became of one command (Core C8,
// `server.reconcile_command`). It is decided from what the client kept --
// never by acting -- in this order:
//
//  - **running**: the command is being carried out here now;
//  - **landed**: a result is kept for it (just sent, or waiting in the offline
//    queue), and that result goes back with the answer. A result the client
//    reported as interrupted is still the result it has;
//  - **unknown**: the client had it -- a record an earlier worker left without
//    a result, or an id it remembers receiving whose result it no longer
//    holds -- and cannot say what became of it; or it has nothing, but what it
//    keeps does not reach back far enough to be sure the command never came
//    (`reachesBack: false`). It says whether the act can be lasting when it
//    knows (`lasting`); Core makes the act again only when it cannot be;
//  - **not_seen**: nothing at all, and what it keeps reaches back far enough:
//    the command never reached this client, so making it again is not a second
//    act. The client refuses that id from then on (`./command-reconciliation.ts`).

import type { ClientGatewayActionResult, ClientGatewayReconcileAnswer } from "@fluxiq/contracts/client-gateway";

/** What a client knows about one command id. */
export type ClientGatewayCommandKnowledge = {
  running: boolean;
  result?: ClientGatewayActionResult | undefined;
  recordLeft: boolean;
  seen: boolean;
  /** Whether what the client keeps reaches back to when the command was sent; absent means it does. */
  reachesBack?: boolean;
  /** Whether the act can make a lasting change, when the client knows. */
  lasting?: boolean | undefined;
};

export function clientGatewayReconcileAnswer(commandId: string, known: ClientGatewayCommandKnowledge): ClientGatewayReconcileAnswer {
  if (known.running) return { commandId, state: "running" };
  if (known.result !== undefined) return { commandId, state: "landed", result: known.result };
  if (known.recordLeft || known.seen || known.reachesBack === false) {
    return known.lasting === undefined ? { commandId, state: "unknown" } : { commandId, state: "unknown", lasting: known.lasting };
  }
  return { commandId, state: "not_seen" };
}
