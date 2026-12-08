import type { SpendingAnswer } from "./types";

/**
 * Reads the spending limits and the spend by team. Null when the person is not
 * allowed to see them (the route refuses with 401 or 403), so the page leaves the
 * section out; any other failure throws.
 */
export async function readSpending(month: string, signal: AbortSignal): Promise<SpendingAnswer | null> {
  const response = await fetch(`/api/platform/v1/commerce/spending?month=${encodeURIComponent(month)}`, { cache: "no-store", signal });
  if (response.status === 401 || response.status === 403) return null;
  if (!response.ok) throw new Error(`spending answered ${response.status}`);
  const body = (await response.json()) as { ok?: boolean; spending?: SpendingAnswer };
  if (body.ok !== true || body.spending === undefined) throw new Error("spending answered no figures");
  return body.spending;
}
