import type { ComputeHostRouteDeps, ComputeRouteAnswer } from "fluxiq/platform";
import { computeChannelServices } from "./compute-channel-services";

/**
 * Runs one host-facing compute route. These routes take no panel session: a host proves itself with
 * its token or its key (design section 4). A server without compute hosts answers 404; a failure that
 * is not a refusal is logged without detail from the request and answered 503.
 */
export async function withComputeHostRoute(request: Request, work: (deps: ComputeHostRouteDeps) => Promise<ComputeRouteAnswer>): Promise<Response> {
  const services = computeChannelServices();
  if (services === null) return json(404, { code: "compute.disabled", error: "This server takes no compute hosts." });
  try {
    const answer = await work(services.routes);
    return json(answer.status, answer.body);
  } catch (error) {
    console.error(`[compute] ${request.method} ${new URL(request.url).pathname} failed: ${error instanceof Error ? error.message : String(error)}`);
    return json(503, { code: "compute.unavailable", error: "Compute hosts are unavailable right now. Try again." });
  }
}

/** The request body as JSON, or a 400 answer's marker when it is not JSON. */
export async function readComputeRouteBody(request: Request): Promise<{ ok: true; body: unknown } | { ok: false; answer: ComputeRouteAnswer }> {
  const text = await request.text();
  try {
    return { ok: true, body: JSON.parse(text) };
  } catch {
    return { ok: false, answer: { status: 400, body: { code: "invalid-request", error: "The body is not JSON." } } };
  }
}

/** Where a request came from, for a host's record: the proxy's last forwarded address, else unknown. */
export function computeRequestAddress(request: Request): string {
  return request.headers.get("x-forwarded-for")?.split(",").pop()?.trim() || "unknown";
}

function json(status: number, body: unknown): Response {
  return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}
