import { appRouteIamContract } from "../../../../../../lib/app-route-iam";
import { answerUsage, withUsageRoute } from "../../../../../../server/commerce/usage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const READ = appRouteIamContract("GET", "/api/platform/v1/commerce/usage");

/** The workspace's estimated model cost for a month (`?month=YYYY-MM`), in total and by project, Flow and run. */
export async function GET(request: Request): Promise<Response> {
  return withUsageRoute(request, READ, (deps) => answerUsage(deps, new URL(request.url)));
}
