import { mountFluxNode } from "../../server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The FluxNode API (`/api/fluxnode/v1/...`) for every client, as its person (t1114 B5):
 * the panel's sign-in from the panel's own origin, a paired client's token, or an API
 * key. Core answers it (`fluxiq/server`, `mountFluxNodeRequest`); this route proves the
 * credential, selects the person's workspace and decides IAM (`../../server`).
 */
export async function GET(request: Request): Promise<Response> {
  return await mountFluxNode(request);
}

export async function POST(request: Request): Promise<Response> {
  return await mountFluxNode(request);
}
