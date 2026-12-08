import { appRouteIamContract } from "../../../../../../lib/app-route-iam";
import { listInvoices, withCommerceRoute } from "../server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const LIST = appRouteIamContract("GET", "/api/platform/v1/commerce/invoices");

/** The paying account's invoices, newest first. */
export async function GET(request: Request): Promise<Response> {
  return withCommerceRoute(request, LIST, (deps) => listInvoices(deps));
}
