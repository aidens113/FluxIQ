export type AutomationStudioCommandLedgerOperation = "claim" | "receipt" | "unknown" | "unsent_refusal";
export type AutomationStudioCommandLedgerMutationProof = { commandId: string; operation: AutomationStudioCommandLedgerOperation; proofDigest: string };
/** Informational observations cannot grant admission or consumed-result clearance. */
export type AutomationStudioCommandRunObservation = {
  readonly projectId: string;
  readonly runId: string;
  readonly records: readonly import("../../../../../client-gateway/service/command-ledger/index.ts").ClientGatewayCommandRecord[];
  readonly historicalUnknownCommandIds: readonly string[];
};
/** Injected trusted owner resolves only privately registered, same-incarnation tickets. */
export type AutomationStudioCommandConsumptionOwner = {
  resolveConsumed(ticket: object): { claim: import("../../../../../client-gateway/service/command-ledger/index.ts").ClientGatewayCommandClaim; receipt: import("../../../../../client-gateway/service/command-ledger/index.ts").ClientGatewayCommandReceipt } | null;
  /**
   * True while every ticket this owner resolved still resolves as it did: what an owner that takes its tickets back all
   * at once, and never one alone, can answer without being asked for each. Absent, each ticket is resolved again before
   * each claim.
   */
  allStand?(): boolean;
};
