// The lineage a result carries: all of it while it fits the contract's list (`fluxNodeRunResultSchema`), and
// past that coarser, never dropped (t1131 finding 16). A value's lineage names where it came from, so an
// entry is joined with its neighbours before one is left out: first one per output array or value at the top
// and source, then one per source for the whole outputs. Only where the distinct sources themselves outnumber
// the contract's list does the list stop, which is the wire's bound on a result.

import type { DataLineage } from "@fluxiq/contracts/fluxnode";

/** At most this many lineage entries go with a result (the contract's `lineage` list). */
const MOST_LINEAGE = 1000;

/** `lineage` as a result carries it. */
export function fluxNodeResultLineage(lineage: readonly DataLineage[]): DataLineage[] {
  if (lineage.length <= MOST_LINEAGE) return [...lineage];
  const byTop = joined(lineage, (entry) => entry.pointer.split("/").slice(0, 2).join("/"));
  if (byTop.length <= MOST_LINEAGE) return byTop;
  return joined(byTop, () => "").slice(0, MOST_LINEAGE);
}

/** One entry for each distinct place `pointerOf` gives and source, naming that place. */
function joined(lineage: readonly DataLineage[], pointerOf: (entry: DataLineage) => string): DataLineage[] {
  const kept = new Map<string, DataLineage>();
  for (const entry of lineage) {
    const pointer = pointerOf(entry);
    const key = `${pointer} ${entry.source.kind === "input" ? entry.source.pointer : entry.stepId ?? ""}`;
    if (!kept.has(key)) kept.set(key, { ...entry, pointer, ...(entry.source.kind === "read" ? { source: { kind: "read" as const, readId: entry.stepId ?? entry.source.readId } } : {}) });
  }
  return [...kept.values()];
}
