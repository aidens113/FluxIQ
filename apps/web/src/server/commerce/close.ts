import path from "node:path";
import { commerceCompositions } from "./compositions";

/**
 * Closes the commerce compositions of a drained FluxIQ root: each stops reconciling and closes its
 * ledger's kept connection (t1121), so nothing waits on the idle timer at exit. Opens nothing; a
 * composition that failed to build has nothing to close.
 */
export async function closeCommerceServices(fluxiqRoot: string): Promise<void> {
  const root = path.resolve(fluxiqRoot);
  const closing: Promise<void>[] = [];
  for (const [key, pending] of commerceCompositions) {
    const [entryRoot] = JSON.parse(key) as string[];
    if (entryRoot !== root) continue;
    closing.push((async () => {
      try {
        // A composition that failed to build gave its error to the caller that asked for it, and holds no ledger.
        const [built] = await Promise.allSettled([pending]);
        if (built.status === "fulfilled") await built.value.close();
      } finally {
        commerceCompositions.delete(key);
      }
    })());
  }
  const outcomes = await Promise.allSettled(closing);
  const failures = outcomes.filter((outcome) => outcome.status === "rejected");
  if (failures.length) throw new AggregateError(failures.map((failure) => failure.reason), "Commerce ledgers could not all close cleanly.");
}
