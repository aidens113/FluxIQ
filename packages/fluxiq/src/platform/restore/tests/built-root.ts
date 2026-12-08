import { randomBytes } from "node:crypto";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { FluxIQ } from "../../../framework/index.ts";
import { fluxiqLayoutV3Paths, initializeFluxIQLayoutV3 } from "../../../framework/layout-v3/index.ts";
import { SQLiteRepository } from "../../../framework/persistence/repository/sqlite-repository.ts";
import { createPlatformStore } from "../../store/index.ts";

/** Provider key values the built root seals; a test proves they never leave in clear. */
export const PRIMARY_KEY_VALUE = "primary-provider-key-value-for-backup-tests";
export const TENANT_KEY_VALUE = "tenant-provider-key-value-for-backup-tests";
export const BUILT_TENANT_ID = "ws-a";
export const BUILT_SIGN_IN = { username: "admin", password: "admin" };

/** A host keyring file as `service` mounts it: one current 32-byte key, owner-only. */
export async function writeHostKeyring(file: string): Promise<void> {
  await writeFile(file, JSON.stringify({ version: 1, currentKeyId: "host-1", keys: { "host-1": randomBytes(32).toString("base64") } }), { mode: 0o600 });
}

function open(rootDir: string, storeId?: string): FluxIQ {
  return FluxIQ.create({ rootDir, loadEnv: false, envFiles: [], modelProvidersEnabled: false, ...(storeId ? { secretKeyProtectionStoreId: storeId } : {}) });
}

/**
 * A data root built through Core's own stores, as a `service` server leaves
 * it: the platform's sign-in directory with its first person (who signs in
 * once, so a credential is sealed), a provider key in the platform root, the
 * platform records of an account and its personal workspace, the layout v3
 * marker, and that workspace's own root holding a key bound to it. The host
 * keyring comes from `FLUXIQ_SECRET_KEYS_KEYRING_FILE`, which the caller sets.
 */
export async function buildRoot(rootDir: string): Promise<{ accountId: string }> {
  const primary = open(rootDir);
  let accountId: string;
  try {
    await primary.setup({ createGitkeep: false, createGuides: false });
    const login = await primary.programs.identityAccess.authenticate(BUILT_SIGN_IN);
    accountId = login.user.id;
    await primary.programs.secretKeys.createKey({ name: "Primary model", kind: "llm", provider: "Anthropic", value: PRIMARY_KEY_VALUE, createdBy: accountId });
    const platform = createPlatformStore({ repository: new SQLiteRepository({ rootDir: primary.paths.databases, kind: "platform.store", layoutVersion: 2 }) });
    await platform.putAccount({
      userId: accountId, email: "owner@example.com", emailVerifiedAtMs: 1, displayName: "Owner", externalId: null,
      identities: [{ provider: "password", subject: "owner@example.com" }], status: "active", disabledReason: null, createdVia: "command-line",
      termsVersion: null, createdAtMs: 1, updatedAtMs: 1, lastSignInAtMs: null, deletion: null
    });
    await platform.putWorkspace({ workspaceId: BUILT_TENANT_ID, kind: "personal", ownerUserId: accountId, createdAtMs: 1 });
    await platform.putMembership({ workspaceId: BUILT_TENANT_ID, userId: accountId, policies: ["FluxIQOwnerFullAccess"], groups: [], status: "active", createdAtMs: 1, updatedAtMs: 1 });
  } finally {
    await primary.close();
  }
  await initializeFluxIQLayoutV3(fluxiqLayoutV3Paths(rootDir));
  const tenant = open(path.join(rootDir, "workspaces", BUILT_TENANT_ID), BUILT_TENANT_ID);
  try {
    await tenant.setup({ createGitkeep: false, createGuides: false });
    await tenant.programs.secretKeys.createKey({ name: "Workspace model", kind: "llm", provider: "Anthropic", value: TENANT_KEY_VALUE, createdBy: accountId });
  } finally {
    await tenant.close();
  }
  return { accountId };
}

/** Signs in on a root as its server would after a restore; resolves with the person's id. */
export async function signInOn(rootDir: string): Promise<string> {
  const fluxiq = open(rootDir);
  try {
    return (await fluxiq.programs.identityAccess.authenticate(BUILT_SIGN_IN)).user.id;
  } finally {
    await fluxiq.close();
  }
}
