import { FLUXNODE_API_METHODS, type FluxNodeApiEndpoint } from "@fluxiq/contracts/fluxnode";
import type { FluxNodeService } from "../../../framework/automation-service/service/fluxnode/index.ts";
import { answerFluxNodeRequest } from "./answer-fluxnode-request.ts";
import { fluxNodeCredentialOf, type FluxNodeCredential } from "./credential-of.ts";
import type { FluxNodeApiOptions } from "../handler-options.ts";
import type { FluxNodeHttpRefusal } from "../http-refusal.ts";
import { fluxNodePersonCaller } from "./person-caller.ts";
import { fluxNodeRefusalResponse } from "./refusal-response.ts";
import { routeFluxNodePath } from "../route-fluxnode-path.ts";
import { fluxNodeSessionOriginRefusal } from "./session-origin-refusal.ts";

/**
 * Who a call is, once the server proved it: the person, the session their model calls are
 * paid through, and the FluxNode service of the workspace they belong to (tenant isolation:
 * the server selected it from the credential, never from the request). Held until `release`.
 */
export type FluxNodeMountSelection = {
  service: FluxNodeService;
  actorUserId: string;
  actorSessionId: string;
  /** Whether the person's authority still stands: their sign-in, pairing or key, and the IAM decision. Asked before the call and before each streamed event. */
  revalidate(): Promise<boolean>;
  release(): void;
};

/** Why the server would not select a caller: not signed in (401), not allowed (403), or authority it could not check (503). */
export type FluxNodeMountRefusal = { status: 401 | 403 | 503; message: string };

export type FluxNodeMountPorts = {
  /** The panel's session id the request's cookie carries, or null. */
  sessionIdOf(request: Request): string | null;
  /** The panel's own origin, the one a cookie call must come from. */
  panelOrigin(request: Request): string;
  /**
   * Proves the credential, selects the person's workspace, and decides the endpoint by IAM
   * (the action and permission the server's table names for `endpoint` and `method`).
   * A revoked or disabled client, key or person answers 401; a missing permission 403.
   */
  select(input: { credential: Exclude<FluxNodeCredential, { kind: "none" }>; endpoint: FluxNodeApiEndpoint; method: string; request: Request }): Promise<{ ok: true; selection: FluxNodeMountSelection } | { ok: false; refusal: FluxNodeMountRefusal }>;
  options?: FluxNodeApiOptions | undefined;
};

/**
 * The FluxNode API as a signed-in person's (t1114 B5): what a server with people mounts at
 * `/api/fluxnode/v1/...`. Every call presents an API key, a paired client's token, or the
 * panel's session cookie (I-8); a cookie call must also come from the panel's own origin. The
 * service then sees the person, whose runs only they can read, answer, stop or control, and
 * whose own key pays. Nothing here grants the open-mode owner: that stays the loopback
 * listener's (`fluxNodeApiHandler`). Every refusal is in the contracts' error shape.
 */
export async function mountFluxNodeRequest(request: Request, ports: FluxNodeMountPorts): Promise<Response> {
  try {
    return await mount(request, ports);
  } catch (error) {
    // Only the error's kind is logged: a credential lookup can carry private state in its message.
    console.error("[FluxIQ] The FluxNode API could not answer a request:", error instanceof Error ? error.name : "non_error");
    return fluxNodeRefusalResponse({ code: "internal", message: "FluxIQ could not answer this request." });
  }
}

async function mount(request: Request, ports: FluxNodeMountPorts): Promise<Response> {
  const credential = fluxNodeCredentialOf({ authorization: request.headers.get("authorization"), sessionId: ports.sessionIdOf(request) });
  if (credential.kind === "none") return fluxNodeRefusalResponse({ code: "unauthenticated", message: "Sign in to FluxIQ, or connect with an API key or a paired client." });
  if (credential.kind === "panel-session") {
    const crossSite = fluxNodeSessionOriginRefusal({ method: request.method, origin: request.headers.get("origin"), fetchSite: request.headers.get("sec-fetch-site"), panelOrigin: ports.panelOrigin(request) });
    if (crossSite) return fluxNodeRefusalResponse(crossSite);
  }
  const route = routeFluxNodePath(new URL(request.url).pathname);
  if (route.endpoint === "malformed") return fluxNodeRefusalResponse({ code: "invalid_request", message: "Malformed request path." });
  if (route.endpoint === "unknown") return fluxNodeRefusalResponse({ code: "invalid_request", status: 404, message: "There is no such FluxNode endpoint." });
  const allowed: readonly string[] = FLUXNODE_API_METHODS[route.endpoint];
  if (!allowed.includes(request.method)) return fluxNodeRefusalResponse({ code: "invalid_request", status: 405, message: `This endpoint takes ${allowed.join(" or ")}.`, headers: { allow: allowed.join(", ") } });
  const selected = await ports.select({ credential, endpoint: route.endpoint, method: request.method, request });
  if (!selected.ok) return fluxNodeRefusalResponse(mountRefusal(selected.refusal));
  const { selection } = selected;
  let handedOver = false;
  try {
    if (!(await selection.revalidate())) return fluxNodeRefusalResponse({ code: "unauthenticated", message: "Your sign-in, pairing or key is no longer valid." });
    const caller = fluxNodePersonCaller(credential.kind, selection.actorUserId, selection.actorSessionId);
    handedOver = true;
    return await answerFluxNodeRequest(request, { service: selection.service, caller, options: ports.options, stillAllowed: () => selection.revalidate(), onEnd: () => selection.release() });
  } finally {
    if (!handedOver) selection.release();
  }
}

function mountRefusal(refusal: FluxNodeMountRefusal): FluxNodeHttpRefusal {
  if (refusal.status === 401) return { code: "unauthenticated", message: refusal.message };
  if (refusal.status === 403) return { code: "forbidden", message: refusal.message };
  return { code: "internal", status: 503, message: refusal.message };
}
