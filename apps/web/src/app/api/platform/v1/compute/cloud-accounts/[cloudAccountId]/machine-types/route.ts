import { appRouteIamContract } from "../../../../../../../../lib/app-route-iam";
import { listMachineTypes, withComputeRoute } from "../../../server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TYPES = appRouteIamContract("GET", "/api/platform/v1/compute/cloud-accounts/[cloudAccountId]/machine-types");

/** The machine types the account offers in `?region=`. */
export async function GET(request: Request, context: { params: Promise<{ cloudAccountId: string }> }): Promise<Response> {
  const { cloudAccountId } = await context.params;
  return withComputeRoute(request, TYPES, (deps) => listMachineTypes(deps, cloudAccountId, new URL(request.url).searchParams));
}
