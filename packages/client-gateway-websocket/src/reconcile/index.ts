// The client's half of in-flight command reconciliation (Core C8): the record
// kept of every command in flight, the ids received and the sessions held, the
// report of a command an earlier worker lost, the answer to a repeated id or
// to Core asking, forgetting the commands Core retires or no longer declares,
// and the rule that an act that can last runs only once its record is kept.
export { clientGatewayReconcileAnswer, type ClientGatewayCommandKnowledge } from "./answer.ts";
export {
  ClientGatewayCommandReconciliation,
  type ClientGatewayCommandReconciliationDeps,
  type ClientGatewayReconcileQuestion,
  type ClientGatewayRepeatAnswer
} from "./command-reconciliation.ts";
export { clientGatewayMayActUnrecorded } from "./may-act-unrecorded.ts";
export { clientGatewayReadDeclaration } from "./read-declaration.ts";
export { ClientGatewayRecordNotKeptError } from "./record-not-kept-error.ts";
export { ClientGatewayInFlightRecordStore, type ClientGatewayInFlightRecordStoreOptions } from "./record-store.ts";
export { ClientGatewaySeenCommandStore, type ClientGatewaySeenCommand, type ClientGatewaySeenCommandStoreOptions } from "./seen-store.ts";
export type { ClientGatewayCommandPlace, ClientGatewayInFlightRecord } from "./types.ts";
