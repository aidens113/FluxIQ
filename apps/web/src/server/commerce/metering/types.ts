import type { CommerceDeploymentMode, CommerceUsageLedger, CommerceUsageRunningPlacement, CommerceUsageRunningTransitions, CommerceUsageSummaryQuery, CommerceUsageSummaryRow, EnvironmentStore } from "fluxiq/platform";

export type UsageMeteringOptions = {
  /** The primary's resolved FluxIQ root, as `getEnvironmentStore` takes it; the usage ledger and the recorder's cursor live under it. */
  root: string;
  now?: () => number;
  /**
   * The running and stopped changes of cloud browsers. By default the interim
   * adapter over the environment store (`createStoreRunningTransitions`);
   * hosted-runs replaces it with the controller's own transitions.
   */
  transitions?: CommerceUsageRunningTransitions;
  /**
   * Fleet's `environmentPlacement`. Without it, or when it answers
   * `undefined`, running time is recorded with pool owner `unknown` and is not
   * chargeable.
   */
  placement?: CommerceUsageRunningPlacement;
  /** Where this server runs; only `service` charges for install compute. `local` by default, which charges nothing. */
  deployment?: CommerceDeploymentMode;
  /**
   * The only way data stored is measured: a workspace's stored bytes now
   * (cloud-data's `getWorkspaceDataBytes`). Without it no storage is metered.
   */
  dataBytes?: (workspaceId: string) => Promise<number>;
  /** The workspaces whose data stored is metered, with their account; by default the workspaces that have a cloud browser record. */
  workspaces?: () => Promise<Array<{ accountId: string; workspaceId: string }>>;
  /** The aligned interval each data-stored event covers; five minutes by default. Running time is not aligned: an interval runs from a running change to the next stopped one. */
  intervalMs?: number;
  /** The price list recorded on every event; the current one by default. */
  priceVersion?: string;
  /** Replace the store, for tests: it is otherwise `getEnvironmentStore(root)`. Read only. */
  environments?: Pick<EnvironmentStore, "listAll">;
  ledger?: CommerceUsageLedger;
  /** Where the recorder keeps its cursor and open intervals; the usage ledger's folder by default. */
  stateDir?: string;
};

export type UsageMetering = {
  /**
   * One pass, called by the composition on a timer: reads the running changes
   * after the durable cursor and appends each interval a stopped change
   * closes, then credits and appends the closed aligned intervals of data
   * stored. Calls never overlap. A failure is thrown after everything else was
   * done, as an `AggregateError`, and what failed is tried again next call.
   */
  sample(): Promise<void>;
  /**
   * The ledger's summary plus every interval still open, up to now, split by
   * pool owner and chargeable. An open interval is reported, never appended.
   */
  summarize(query: CommerceUsageSummaryQuery): Promise<CommerceUsageSummaryRow[]>;
  /** The ledger usage is appended to, for the summaries that need only closed intervals. */
  readonly ledger: CommerceUsageLedger;
  close(): Promise<void>;
};
