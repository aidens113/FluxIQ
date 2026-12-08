import type { CloudAdmissionService, CommerceBillingService, CommerceInvoiceService, CommerceUsageLedger } from "fluxiq/platform";

/**
 * The billing service, cloud admission, the account's invoices and the usage
 * ledger metering appends to. `stop` ends the reconciliation and metering
 * timers; `close` also closes the stores' kept connections, for shutdown.
 */
export type CommerceComposition = {
  service: CommerceBillingService;
  admission: CloudAdmissionService<unknown>;
  invoices: CommerceInvoiceService;
  usage: Pick<CommerceUsageLedger, "summarize">;
  stop(): void;
  close(): Promise<void>;
};
const state = globalThis as typeof globalThis & { __fluxiqCommerceBilling?: Map<string, Promise<CommerceComposition>> };

/** Shared across separately bundled Next routes; keyed by the FluxIQ root and the configuration file. */
export const commerceCompositions = state.__fluxiqCommerceBilling ??= new Map<string, Promise<CommerceComposition>>();
