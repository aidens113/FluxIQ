import type { WorkspaceUsage } from "./types";

/** Reads the estimated model cost of a month; throws when it cannot, so the page shows its error. */
export async function readUsage(month: string, signal: AbortSignal): Promise<WorkspaceUsage> {
  const response = await fetch(`/api/platform/v1/commerce/usage?month=${encodeURIComponent(month)}`, { cache: "no-store", signal });
  if (!response.ok) throw new Error(`usage answered ${response.status}`);
  const body = (await response.json()) as { ok?: boolean; usage?: WorkspaceUsage };
  if (body.ok !== true || body.usage === undefined) throw new Error("usage answered no figures");
  return body.usage;
}
