import path from "node:path";
import { SQLiteCommerceUsageLedger } from "fluxiq/platform";
import type { CommerceUsageSummaryRow } from "fluxiq/platform";
import { getEnvironmentStore } from "../../environments";
import { mergeSummaryRows } from "./merge-summary-rows";
import { createRunningRecorder } from "./record-running-intervals";
import { createRunningRecorderState } from "./running-recorder-state";
import { createDataStoredSampler } from "./sample-data-stored";
import { createStoreRunningTransitions } from "./store-running-transitions";
import type { UsageMetering, UsageMeteringOptions } from "./types";

const DEFAULT_INTERVAL_MS = 5 * 60_000;
const DEFAULT_PRICE_VERSION = "2026-12";

/**
 * The usage meter of a hosted server. Cloud browsers stop when idle and start
 * on demand, and a dedicated browser is paid for while held, running or not,
 * so running time is metered for cost reports: from the controller's running
 * and stopped changes, as events whose id is the opening change (a retried
 * start or stop never bills twice), each with its pool, pool owner and whether
 * it is chargeable. Data stored is measured by the injected `dataBytes`.
 */
export function createUsageMetering(options: UsageMeteringOptions): UsageMetering {
  const now = options.now ?? Date.now;
  const intervalMs = options.intervalMs ?? DEFAULT_INTERVAL_MS;
  if (!Number.isSafeInteger(intervalMs) || intervalMs <= 0) throw new TypeError("The usage interval must be a positive whole number of milliseconds");
  const priceVersion = options.priceVersion ?? DEFAULT_PRICE_VERSION;
  const environments = options.environments ?? getEnvironmentStore(options.root);
  const ledgerDir = path.join(path.resolve(options.root), "platform", "commerce-usage");
  const own = options.ledger === undefined ? new SQLiteCommerceUsageLedger({ rootDir: ledgerDir }) : null;
  const ledger = options.ledger ?? own!;
  const deployment = options.deployment ?? "local";
  const recorder = createRunningRecorder({
    transitions: options.transitions ?? createStoreRunningTransitions({ store: environments, now }),
    ledger,
    placement: options.placement,
    deployment,
    priceVersion,
    state: createRunningRecorderState(options.stateDir ?? ledgerDir)
  });
  const dataBytes = options.dataBytes;
  const stored = dataBytes === undefined ? null : createDataStoredSampler({
    ledger,
    dataBytes,
    intervalMs,
    priceVersion,
    workspaces: options.workspaces ?? (async () => {
      const workspaces = new Map<string, { accountId: string; workspaceId: string }>();
      for (const record of await environments.listAll()) if (record.observed !== "deleted") workspaces.set(record.workspaceId, { accountId: record.accountId, workspaceId: record.workspaceId });
      return [...workspaces.values()];
    })
  });
  let queue: Promise<void> = Promise.resolve();

  async function observe(): Promise<void> {
    const errors: unknown[] = [];
    try {
      await recorder.record();
    } catch (error) {
      errors.push(error);
    }
    if (stored !== null) {
      try {
        errors.push(...await stored.observe(now()));
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length > 0) throw new AggregateError(errors, "Usage metering could not record everything it observed");
  }

  return {
    ledger,
    sample() {
      const run = queue.then(observe, observe);
      queue = run.then(() => undefined, () => undefined);
      return run;
    },
    async summarize(query) {
      const rows = await ledger.summarize(query);
      const open: CommerceUsageSummaryRow[] = (await recorder.open(now()))
        .filter((interval) => interval.accountId === query.accountId && interval.startMs >= query.fromMs && interval.startMs < query.toMs)
        .map((interval) => ({ meter: "dedicated-environment", unit: "ms", quantity: interval.quantity, workspaceId: interval.workspaceId, environmentId: interval.environmentId, poolOwner: interval.poolOwner, chargeable: interval.chargeable }));
      return mergeSummaryRows(rows, open);
    },
    async close() {
      await queue;
      await own?.close();
    }
  };
}
