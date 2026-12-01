import type { FluxNodeMountPorts } from "fluxiq/server";
import type { AppRouteIamContract } from "../../../../lib/app-route-iam";
import { workspaceRouteContext } from "../../../../lib/workspaces";

type Selected = Awaited<ReturnType<FluxNodeMountPorts["select"]>>;

/**
 * A panel sign-in or a paired client's token, proved and decided by the panel's own route
 * machinery (`workspaceRouteContext`): the identity, the workspace it selects (tenant
 * isolation), a revoked or disabled client or person refused, and the endpoint's IAM
 * contract decided for that caller. The person's model calls are paid through their
 * authenticated session: the panel session's id, or the paired client's gateway actor
 * session (`client-gateway:<id>`), never one the request names.
 *
 * The route machinery picks its channel from the cookie, so the request it reads carries
 * exactly the credential chosen: a token call's cookie is left out (a bearer wins), and a
 * cookie call's `Authorization` too. It reads only headers, so no body is copied.
 */
export async function selectFluxNodeSession(request: Request, kind: "panel-session" | "paired-client", contract: AppRouteIamContract): Promise<Selected> {
  const headers = new Headers(request.headers);
  headers.delete(kind === "paired-client" ? "cookie" : "authorization");
  const selected = await workspaceRouteContext(new Request(request.url, { method: "GET", headers, signal: request.signal }), contract, {});
  if (!selected.ok) return { ok: false, refusal: { status: selected.status, message: selected.error } };
  const { context } = selected;
  if ((kind === "panel-session") !== (context.caller.channel === "panel")) {
    context.release();
    return { ok: false, refusal: { status: 401, message: "Authentication required" } };
  }
  return {
    ok: true,
    selection: {
      service: context.fluxiq.programs.fluxNodes,
      actorUserId: context.caller.actor.userId,
      actorSessionId: context.caller.actor.sessionId,
      revalidate: async () => (await context.revalidate()).ok && context.current(),
      release: () => context.release()
    }
  };
}
