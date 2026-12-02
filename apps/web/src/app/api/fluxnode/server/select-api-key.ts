import type { FluxIQ } from "fluxiq";
import { KeySessionError, keySessionActorId, type KeySessionService } from "fluxiq/platform";
import type { FluxNodeMountPorts } from "fluxiq/server";
import { authorizeAppRoute, type AppRouteActor, type AppRouteIamContract } from "../../../../lib/app-route-iam";

type Selected = Awaited<ReturnType<FluxNodeMountPorts["select"]>>;
type Refusal = Extract<Selected, { ok: false }>["refusal"];

/** What an API key's call needs of the server: its key sessions and its workspaces. */
export type FluxNodeApiKeyDeps = {
  keySessions(): Promise<Pick<KeySessionService, "authenticate">>;
  workspaces(): {
    readonly tenancy: "single" | "multi";
    readonly primaryWorkspaceId: string;
    primary(): { fluxiq: FluxIQ };
    acquire(workspaceId: string): Promise<{ workspaceId: string; fluxiq: FluxIQ; release(): void }>;
  };
};

/**
 * An API key's session (`fxs1.`, from the SDK's signed key exchange), proved by Core's key
 * sessions (`fluxiq/platform`, `KeySessionService.authenticate`): it names the person and
 * the one workspace the key was enrolled for, and a revoked key, an expired session or a
 * person no longer eligible is refused there. That workspace is the one selected (tenant
 * isolation: the request names none), the person must still be enabled with a role, and
 * the endpoint is decided by IAM for them with no channel, as their sign-in would be. Each
 * revalidation proves the key again, so revoking it ends a stream at its next event.
 *
 * The run's payer is the key session itself, `key-session:<keyId>:<digest>`
 * (`keySessionActorId`): the session named by the digest the key store keeps, never by its
 * bearer. Secret Keys reads it as a `key-session` principal and proves the session again
 * through these same key sessions (`secretKeySessions`, `lib/fluxiq.ts`) at each release, so
 * the person's own model key pays until the key or the session is revoked or expires, or the
 * person is no longer eligible.
 */
export async function selectFluxNodeApiKey(token: string, contract: AppRouteIamContract, deps: FluxNodeApiKeyDeps): Promise<Selected> {
  const proved = await prove(token, deps);
  if ("refusal" in proved) return { ok: false, refusal: proved.refusal };
  const { userId, workspaceId, keyId } = proved;
  const payer = keySessionActorId({ keyId, token });
  const manager = deps.workspaces();
  if (manager.tenancy === "single" && workspaceId !== manager.primaryWorkspaceId) return { ok: false, refusal: { status: 401, message: "Authentication required" } };
  const lease = await manager.acquire(workspaceId);
  let released = false;
  const release = (): void => {
    if (released) return;
    released = true;
    lease.release();
  };
  const identity = manager.tenancy === "multi" ? manager.primary().fluxiq.programs.identityAccess : lease.fluxiq.programs.identityAccess;
  const decide = async (): Promise<Refusal | null> => {
    const again = await prove(token, deps);
    if ("refusal" in again) return again.refusal;
    if (again.userId !== userId || again.workspaceId !== workspaceId || again.keyId !== keyId) return { status: 401, message: "Authentication required" };
    const directory = await identity.snapshot();
    const user = directory.users.find((candidate) => candidate.id === userId && candidate.enabled);
    const role = user && directory.roles.find((candidate) => candidate.id === user.roleId);
    if (!role) return { status: 401, message: "Authentication required" };
    const actor: AppRouteActor = { sessionId: `api-key:${keyId}`, userId, roleId: role.id, permissions: [...role.permissions] };
    let unavailable = false;
    const refusal = await authorizeAppRoute({ authorize: async (input) => {
      const result = await lease.fluxiq.programs.api.authorize(input);
      if (!result.allowed && (result.decision?.failure === "policy_unavailable" || (result.response.errorCode !== "authorization.required" && result.response.errorCode !== "authorization.forbidden"))) unavailable = true;
      return result;
    } }, contract, "api-key", actor);
    if (unavailable) return { status: 503, message: "Request authority could not be verified." };
    return refusal ? { status: refusal.status, message: refusal.error } : null;
  };
  let handedOver = false;
  try {
    const first = await decide();
    if (first) return { ok: false, refusal: first };
    handedOver = true;
    return {
      ok: true,
      selection: {
        service: lease.fluxiq.programs.fluxNodes,
        actorUserId: userId,
        actorSessionId: payer,
        revalidate: async () => !released && (await decide()) === null,
        release
      }
    };
  } finally {
    if (!handedOver) release();
  }
}

async function prove(token: string, deps: FluxNodeApiKeyDeps): Promise<{ userId: string; workspaceId: string; keyId: string } | { refusal: Refusal }> {
  try {
    const authenticated = await (await deps.keySessions()).authenticate(token);
    const workspaceId = authenticated.principal.workspaceId;
    if (!workspaceId) return { refusal: { status: 401, message: "Authentication required" } };
    return { userId: authenticated.principal.id, workspaceId, keyId: authenticated.keyId };
  } catch (error) {
    if (error instanceof KeySessionError && error.status < 500) return { refusal: { status: 401, message: "Authentication required" } };
    // A key store that cannot answer is not a refused key: say so, never what it said.
    return { refusal: { status: 503, message: "Request authority could not be verified." } };
  }
}
