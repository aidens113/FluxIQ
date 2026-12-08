import { workspaceRouteContext } from "../../../lib/workspaces";
import type { WorkspaceRouteRefusal } from "../../../lib/workspaces";
import type { AppRouteIamContract } from "../../../lib/app-route-iam";
import { getSpendingPort } from "./get-spending-port";
import { studioUsageSource } from "./studio-usage-source";
import type { UsageRouteAnswer, UsageRouteDeps } from "./types";

/**
 * Runs one usage or spending route for a signed-in panel caller, decided by its
 * IAM contract in the workspace its session works in (never one the request
 * names), and revalidated after the work, so a session that ended or lost the
 * right meanwhile gets no answer. It needs a workspace, not a billing provider:
 * it works in every mode, a local panel included.
 */
export async function withUsageRoute(request: Request, contract: AppRouteIamContract, work: (deps: UsageRouteDeps) => Promise<UsageRouteAnswer>): Promise<Response> {
  const selected = await workspaceRouteContext(request, contract);
  if (!selected.ok) return refusal(selected);
  const context = selected.context;
  try {
    const before = await context.revalidate();
    if (!before.ok) return refusal(before);
    const answer = await work({ workspaceId: context.workspaceId, userId: context.binding.userId, source: studioUsageSource(context.fluxiq.programs.automationStudio), spending: await getSpendingPort(), now: Date.now });
    const after = await context.revalidate();
    if (!after.ok) return refusal(after);
    if (!context.current()) return refusal({ ok: false, status: 401, error: "Authentication required" });
    return json(answer.status, answer.body);
  } catch (error) {
    console.error(`[usage] ${contract.method} ${contract.path} failed: ${error instanceof Error ? error.message : String(error)}`);
    return json(500, { ok: false, code: "usage.failed", error: "The usage could not be read." });
  } finally {
    context.release();
  }
}

function refusal(refused: WorkspaceRouteRefusal): Response {
  return json(refused.status, { ok: false, code: refused.status === 401 ? "unauthenticated" : refused.status === 403 ? "forbidden" : "temporarily_unavailable", error: refused.error });
}

function json(status: number, body: unknown): Response {
  return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}
