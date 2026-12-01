import type { ClientGatewayService } from "../../../client-gateway/index.ts";
import type { IdentityAccessService } from "../../identity-access/index.ts";
import { KeySessionError, type KeySessionService } from "../../../platform/keys/index.ts";
import type { SecretKeysService, SecretKeyUseAuthority, SecretKeyUsePrincipal } from "../../secret-keys/index.ts";
import type { GlobalProgramApiRegistry, ProgramApiActor } from "../api.ts";
import { PAIRED_CLIENT_PERMISSIONS } from "../paired-client/index.ts";

/**
 * A hosted tenant's own check of a principal: primary identity and membership. Never asked about a key session,
 * which the host's key sessions prove (`SecretKeySessionProof`), so a tenant's resolver needs no branch for one.
 */
export type SecretKeyPrincipalAuthority = (principal: Exclude<SecretKeyUsePrincipal, { kind: "key-session" }>) => Promise<{ actor: ProgramApiActor; expiresAtMs: number } | null>;

/**
 * How a `key-session` principal is proved: the host's key sessions (`KeySessionService.validateSession`), the
 * workspace this runtime serves (a key enrolled for another is refused), and the directory its people sign in to.
 */
export type SecretKeySessionProof = {
  sessions: () => Promise<Pick<KeySessionService, "validateSession">>;
  workspaceId: string;
  people: () => Promise<IdentityAccessService>;
};


/** How long one decision for a principal with no session of its own stands. The use it authorizes is claimed at once. */
const UNSESSIONED_DECISION_MS = 10_000;

/** Local host authority. Hosted tenants supply primary identity and membership checks instead. */
export function localSecretKeyUseAuthority(input: {
  identity: IdentityAccessService;
  gateway: ClientGatewayService;
  keys: SecretKeysService;
  api: GlobalProgramApiRegistry;
  resolvePrincipal?: SecretKeyPrincipalAuthority;
  /** Proves a `key-session` principal. Absent (a host that issues no key sessions), every key session is refused. */
  keySessions?: SecretKeySessionProof | undefined;
}): SecretKeyUseAuthority {
  /** The person as the identity directory has them now, with the permissions the channel they act through allows. */
  const directoryActor = async (userId: string, sessionId: string, client: boolean, identity: IdentityAccessService = input.identity): Promise<ProgramApiActor | null> => {
    const directory = await identity.snapshot();
    const user = directory.users.find((candidate) => candidate.id === userId && candidate.enabled);
    const role = user && directory.roles.find((candidate) => candidate.id === user.roleId);
    if (!role) return null;
    return client
      ? { userId, sessionId, roleId: role.id, permissions: role.permissions.filter((p) => PAIRED_CLIENT_PERMISSIONS.includes(p)), channel: "paired-client" }
      : { userId, sessionId, roleId: role.id, permissions: role.permissions };
  };
  return async ({ principal, key }) => {
    let actor: ProgramApiActor;
    let expiresAtMs: number;
    // A Flow's standing result-check grant, which once let a run nobody watched use a person's key, went with that
    // run (t1114 B16): no grant can be stored or redeemed, so a `standing` principal is refused outright.
    if (principal.kind === "standing") return null;
    if (principal.kind === "key-session") {
      const proved = await provedKeySession(input.keySessions, principal);
      if (!proved) return null;
      // As their own sign-in would act: the person's role in the directory they sign in to, with no channel.
      const found = await directoryActor(principal.userId, `key-session:${principal.keyId}`, false, await input.keySessions!.people());
      if (!found) return null;
      actor = found;
      expiresAtMs = proved.expiresAtMs;
    } else if (input.resolvePrincipal) {
      const current = await input.resolvePrincipal(principal);
      if (!current || current.actor.userId !== principal.userId || current.expiresAtMs <= Date.now()) return null;
      actor = current.actor;
      expiresAtMs = current.expiresAtMs;
    } else if (principal.kind === "session") {
      const auth = await input.identity.validateSession(principal.sessionId);
      if (!auth || auth.user.id !== principal.userId) return null;
      actor = { userId: auth.user.id, sessionId: principal.sessionId, roleId: auth.role.id, permissions: auth.role.permissions, channel: "panel" };
      expiresAtMs = auth.session.expiresAtMs;
    } else {
      if (!await input.gateway.vouchesForClient(principal.trustedClientId, principal.userId)) return null;
      const found = await directoryActor(principal.userId, `trusted-client:${principal.trustedClientId}`, true);
      if (!found) return null;
      actor = found;
      expiresAtMs = Date.now() + UNSESSIONED_DECISION_MS;
    }
    const ownerUserId = key.createdBy;
    if (!ownerUserId) return null;
    if (ownerUserId !== principal.userId) {
      // Another person's key pays only as the workspace's lent key: chosen for
      // the workspace and offered by its holder, both read again at this use,
      // so withdrawing either stops it. That holds for the assistant.
      if (principal.purpose !== "workspace-assistant") return null;
      const choice = await input.keys.modelKeys.resolveAssistant();
      if (!choice.ok || choice.keyId !== key.id || choice.ownerId !== ownerUserId || !choice.chosenForWorkspace || !choice.offeredByHolder) return null;
      // The offer delegates only this use, never key reveal: the assistant's message.
      if (!(await input.api.authorize({ actor, action: "studio:SendPanelMessage", permission: "programs.write", resources: { kind: "user", self: true }, programId: "automation-studio" })).allowed) return null;
    } else if (!(await input.api.authorize({ actor, action: "secrets:UseKey", permission: "programs.write", resources: { kind: "key", keyId: key.id }, programId: "secret-keys" })).allowed) return null;
    return { ownerUserId, expiresAtMs };
  };
}

type KeySessionPrincipal = Extract<SecretKeyUsePrincipal, { kind: "key-session" }>;

/**
 * The key session proved again through the host's key sessions, or null: none configured, a session or key
 * revoked or expired, a person no longer eligible, or a session of another key, person or workspace. A key store
 * that cannot answer is not a refusal: its failure propagates, and the use fails with it.
 */
async function provedKeySession(proof: SecretKeySessionProof | undefined, principal: KeySessionPrincipal): Promise<{ expiresAtMs: number } | null> {
  if (!proof) return null;
  let proved: Awaited<ReturnType<KeySessionService["validateSession"]>>;
  try {
    proved = await (await proof.sessions()).validateSession({ keyId: principal.keyId, sessionRef: principal.sessionRef });
  } catch (error) {
    if (error instanceof KeySessionError) return null;
    throw error;
  }
  if (proved.keyId !== principal.keyId || proved.principal.id !== principal.userId || proved.principal.workspaceId !== proof.workspaceId) return null;
  return { expiresAtMs: proved.expiresAtMs };
}
