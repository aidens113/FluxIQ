import { currentMonth } from "./current-month";
import { readWorkspaceUsage } from "./read-workspace-usage";
import type { UsageRouteAnswer, UsageRouteDeps } from "./types";

/** `GET usage?month=YYYY-MM` (default: this UTC month): the workspace's estimated model cost, by project, Flow and run. */
export async function answerUsage(deps: UsageRouteDeps, url: URL): Promise<UsageRouteAnswer> {
  const month = url.searchParams.get("month") ?? currentMonth(deps.now());
  const usage = await readWorkspaceUsage(deps.source, month);
  if (usage === null) return { status: 400, body: { ok: false, code: "usage.bad_month", error: "month must look like 2027-01." } };
  return { status: 200, body: { ok: true, usage } };
}
