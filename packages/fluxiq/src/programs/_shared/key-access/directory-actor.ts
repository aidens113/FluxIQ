import type { IdentityAccessService } from "../../identity-access/index.ts";
import type { ProgramApiActor } from "../api.ts";
import { PAIRED_CLIENT_PERMISSIONS } from "../paired-client/index.ts";

/**
 * The person as the identity directory has them now, with the permissions the channel they act through allows:
 * null when they are not an enabled user with a role. A paired client keeps only the permissions a paired client may use.
 */
export async function directoryActor(identity: Pick<IdentityAccessService, "snapshot">, userId: string, sessionId: string, client: boolean): Promise<ProgramApiActor | null> {
  const directory = await identity.snapshot();
  const user = directory.users.find((candidate) => candidate.id === userId && candidate.enabled);
  const role = user && directory.roles.find((candidate) => candidate.id === user.roleId);
  if (!role) return null;
  return client
    ? { userId, sessionId, roleId: role.id, permissions: role.permissions.filter((p) => PAIRED_CLIENT_PERMISSIONS.includes(p)), channel: "paired-client" }
    : { userId, sessionId, roleId: role.id, permissions: role.permissions };
}
