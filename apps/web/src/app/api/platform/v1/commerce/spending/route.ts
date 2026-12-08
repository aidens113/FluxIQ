import { appRouteIamContract } from "../../../../../../lib/app-route-iam";
import { deleteSpendingLimit, putSpendingLimit, spendingAnswer, withUsageRoute } from "../../../../../../server/commerce/usage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const READ = appRouteIamContract("GET", "/api/platform/v1/commerce/spending");
const WRITE = appRouteIamContract("PUT", "/api/platform/v1/commerce/spending");
const REMOVE = appRouteIamContract("DELETE", "/api/platform/v1/commerce/spending");

/** The workspace's spending limits with this month's use, their change history, and spend by team. */
export async function GET(request: Request): Promise<Response> {
  return withUsageRoute(request, READ, (deps) => spendingAnswer(deps, new URL(request.url)));
}

/** Creates a limit (no `limitId`) or changes one's monthly amount (`limitId`). */
export async function PUT(request: Request): Promise<Response> {
  return withUsageRoute(request, WRITE, async (deps) => putSpendingLimit(deps, await request.text()));
}

/** Removes the limit named by `?limitId=`. */
export async function DELETE(request: Request): Promise<Response> {
  return withUsageRoute(request, REMOVE, (deps) => deleteSpendingLimit(deps, new URL(request.url)));
}
