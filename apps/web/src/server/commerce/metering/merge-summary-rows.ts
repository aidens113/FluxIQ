import type { CommerceUsageSummaryRow } from "fluxiq/platform";

/** Adds `extra` rows into `rows` where meter, workspace, environment, pool owner and chargeable agree. */
export function mergeSummaryRows(rows: CommerceUsageSummaryRow[], extra: CommerceUsageSummaryRow[]): CommerceUsageSummaryRow[] {
  const merged = rows.map((row) => ({ ...row }));
  for (const row of extra) {
    const same = merged.find((held) => held.meter === row.meter && held.workspaceId === row.workspaceId && held.environmentId === row.environmentId && held.poolOwner === row.poolOwner && held.chargeable === row.chargeable);
    if (same === undefined) merged.push({ ...row });
    else same.quantity += row.quantity;
  }
  return merged;
}
