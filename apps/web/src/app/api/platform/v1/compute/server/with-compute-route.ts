import { readBearerToken } from "fluxiq/server";
import type { AppRouteIamContract } from "../../../../../../lib/app-route-iam";
import { workspaceRouteContext } from "../../../../../../lib/workspaces";
import type { WorkspaceRouteRefusal } from "../../../../../../lib/workspaces";
import { getComputeService } from "../../../../../../server/compute";
import { refused } from "./answer";
import { readOperationId } from "./read-operation-id";
import { refusalAnswer } from "./refusal-answer";
import type { ComputeRouteAnswer, ComputeRouteDeps } from "./types";
import { withoutSecrets } from "./without-secrets";

/**
 * Runs one compute management route for a signed-in panel caller, decided by its IAM contract in the workspace
 * its session works in (never one the request names), and revalidated after the work, so a session that ended
 * or lost the right meanwhile gets no answer.
 *
 * - A server that runs no compute answers 404 before anything else.
 * - A request carrying an API key or paired-client token is refused whatever else it carries: these routes
 *   accept the panel's sign-in alone, and a key decides a request by itself, never falling back to a cookie
 *   (I-AUTH-PRECEDENCE).
 * - A mutation needs an `Idempotency-Key`, which is the service's operation id; repeating it answers the first result.
 * - A refusal of the service is answered with its sentence; any other failure is 503 without detail.
 * - No answer carries a secret-named field (`withoutSecrets`).
 */
export async function withComputeRoute(request: Request, contract: AppRouteIamContract, work: (deps: ComputeRouteDeps) => Promise<ComputeRouteAnswer>): Promise<Response> {
  const service = getComputeService();
  if (service === null) return respond(refused(404, "compute.disabled", "This server has no compute hosts."));
  if (readBearerToken(request.headers.get("authorization")) !== null) {
    return respond(refused(403, "compute.key_not_accepted", "Compute settings are changed from the panel, signed in as a person."));
  }
  const mutation = contract.method !== "GET";
  const operationId = readOperationId(request);
  const selected = await workspaceRouteContext(request, contract);
  if (!selected.ok) return respond(authRefusal(selected));
  const context = selected.context;
  try {
    if (mutation && operationId === null) return respond(refused(400, "compute.operation_required", "Send an Idempotency-Key of 8 to 128 letters, digits, dots, dashes, underscores or colons."));
    const before = await context.revalidate();
    if (!before.ok) return respond(authRefusal(before));
    const answer = await work({ service, scope: { kind: "install" }, userId: context.binding.userId, operationId: operationId ?? "" });
    const after = await context.revalidate();
    if (!after.ok) return respond(authRefusal(after));
    if (!context.current()) return respond(refused(401, "unauthenticated", "Authentication required"));
    return respond(answer);
  } catch (error) {
    const refusal = refusalAnswer(error);
    if (refusal !== null) return respond(refusal);
    console.error(`[compute] ${contract.method} ${contract.path} failed: ${error instanceof Error ? error.name : "error"}`);
    return respond(refused(503, "compute.failed", "That could not be done. Try again; repeating it will not do it twice."));
  } finally {
    context.release();
  }
}

function authRefusal(refusal: WorkspaceRouteRefusal): ComputeRouteAnswer {
  return refused(refusal.status, refusal.status === 401 ? "unauthenticated" : refusal.status === 403 ? "forbidden" : "temporarily_unavailable", refusal.error);
}

function respond(answer: ComputeRouteAnswer): Response {
  return Response.json(withoutSecrets(answer.body), { status: answer.status, headers: { "cache-control": "no-store" } });
}
