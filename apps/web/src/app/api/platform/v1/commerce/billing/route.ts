import { appRouteIamContract } from "../../../../../../lib/app-route-iam";
import { billingOverview, withCommerceRoute } from "../server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const OVERVIEW = appRouteIamContract("GET", "/api/platform/v1/commerce/billing");

/** The paying account's state, plan, grants, grace and retention dates, seats and this month's cloud browser usage. */
export async function GET(request: Request): Promise<Response> {
  return withCommerceRoute(request, OVERVIEW, (deps) => billingOverview(deps));
}
