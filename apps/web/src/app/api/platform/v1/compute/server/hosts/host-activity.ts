import { answer } from "../answer";
import { invalid } from "../invalid";
import { isId } from "../is-id";
import type { ComputeRouteAnswer, ComputeRouteDeps } from "../types";

/** How many rows one page of a host's activity holds (the page's "Show older" asks for the next). */
const ACTIVITY_PAGE_SIZE = 50;

/** One host's activity, newest first, 50 at a time; `before` (milliseconds) asks for the older ones. */
export async function hostActivity(deps: ComputeRouteDeps, hostId: string, query: URLSearchParams): Promise<ComputeRouteAnswer> {
  if (!isId(hostId)) return invalid("Name the compute host.");
  const beforeText = query.get("before");
  const before = beforeText === null ? undefined : Number(beforeText);
  if (before !== undefined && (!Number.isSafeInteger(before) || before < 0)) return invalid("`before` is a time in milliseconds.");
  // One extra row tells whether older activity exists, so "show older" appears only when there is more.
  const rows = await deps.service.hostActivity(deps.scope, hostId, { ...(before === undefined ? {} : { beforeMs: before }), limit: ACTIVITY_PAGE_SIZE + 1 });
  return answer({ activity: rows.slice(0, ACTIVITY_PAGE_SIZE), more: rows.length > ACTIVITY_PAGE_SIZE });
}
