import { appRouteIamContract } from "../../../../../../lib/app-route-iam";
import { createPortal, withCommerceRoute } from "../server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const OPEN = appRouteIamContract("POST", "/api/platform/v1/commerce/portal");

/** Opens the provider's billing portal for the paying account and answers its URL. */
export async function POST(request: Request): Promise<Response> {
  return withCommerceRoute(request, OPEN, (deps) => createPortal(deps));
}
