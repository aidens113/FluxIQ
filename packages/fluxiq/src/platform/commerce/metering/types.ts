/** What a usage event measures: a dedicated environment's running time, or a workspace's data stored, in bytes over time. */
export type CommerceUsageMeter = "dedicated-environment" | "storage";

/**
 * Whose compute pool an environment ran in: `install` is the install's own
 * compute (FluxIQ's on FluxIQ Cloud), `workspace` is the customer's enrolled
 * hosts or own cloud account, `unknown` is an environment no placement was
 * found for, and `none` is a fact with no pool at all (stored data).
 */
export type CommerceUsagePoolOwner = "install" | "workspace" | "unknown" | "none";

/**
 * One metered fact: a quantity of one meter over one closed interval. Model
 * cost is never metered here, customers keep their own model keys. A
 * corrected figure is a new event with `source: "adjustment"` (the only source
 * whose quantity may be negative), never a changed or removed one.
 */
export type CommerceUsageEvent = {
  /** Unique per fact; the same event again is a duplicate, a different event under the same id is a conflict. */
  eventId: string;
  accountId: string;
  workspaceId: string;
  environmentId: string | null;
  runId: string | null;
  meter: CommerceUsageMeter;
  /** `ms` for `dedicated-environment`, `byte-ms` for `storage`. */
  unit: "ms" | "byte-ms";
  quantity: number;
  /** The interval the quantity covers: start inclusive, end exclusive, in epoch milliseconds. */
  intervalStartMs: number;
  intervalEndMs: number;
  /** The price list in force when the fact was measured, so a later price change never re-prices it. */
  priceVersion: string;
  /** Who measured it, such as `sampler`, `transitions` or `adjustment`. */
  source: string;
  /** The compute pool the environment ran in; null when unknown or when the fact has no pool. */
  poolId: string | null;
  poolOwner: CommerceUsagePoolOwner;
  /**
   * True only for running time in an `install` pool on a `service`
   * deployment: the one compute FluxIQ charges for. Recorded with the fact so
   * a later change of rule never re-prices it.
   */
  chargeable: boolean;
};

export type CommerceUsageAppendResult = { duplicate: boolean };

export type CommerceUsageSummaryQuery = {
  accountId: string;
  /** Events whose interval starts in `[fromMs, toMs)` are counted. */
  fromMs: number;
  toMs: number;
};

export type CommerceUsageSummaryRow = {
  meter: CommerceUsageMeter;
  unit: "ms" | "byte-ms";
  quantity: number;
  workspaceId: string;
  environmentId: string | null;
  poolOwner: CommerceUsagePoolOwner;
  chargeable: boolean;
};

/** Interface S3: the append-only usage ledger. It has no update and no delete. */
export interface CommerceUsageLedger {
  /** Records the event; the same event again is `{ duplicate: true }`; a different one under its id throws `CommerceUsageConflictError`. */
  append(event: CommerceUsageEvent): Promise<CommerceUsageAppendResult>;
  /** The recorded event under this id, or null. */
  get(eventId: string): Promise<CommerceUsageEvent | null>;
  summarize(query: CommerceUsageSummaryQuery): Promise<CommerceUsageSummaryRow[]>;
}
