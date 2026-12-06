import { mkdir, stat } from "node:fs/promises";
import path from "node:path";
import { activeServerSettings, fluxiqLayoutV3Paths, fluxiqWorkspaceRootDir, initializeFluxIQLayoutV3, inspectFluxIQLayoutV3, serverSetting, type FluxIQ, type FluxIQOptions, type ServerSettingsLayer } from "fluxiq";
import type { IdentityAccessService } from "fluxiq";
import type { HeldKeys } from "fluxiq/secret-keys";
import { initializeFluxIQWebStorage } from "./initialize-storage";

/** The server storage settings that place an instance's storage; any of them pointing outside a tenant's root would share it between tenants. */
const STORAGE_DIRECTORY_SETTINGS = [
  "server.storage.fluxiqDir", "server.storage.dataDir", "server.storage.databasesDir", "server.storage.inputsDir",
  "server.storage.outputsDir", "server.storage.streamsDir", "server.storage.domainsDir", "server.storage.domainProgramsDir",
  "server.storage.domainInputsDir", "server.storage.domainOutputsDir", "server.storage.domainConfigsDir",
  "server.storage.domainDataDir", "server.storage.domainDatabasesDir", "server.storage.recordingsDir",
  "server.storage.policiesDir", "server.storage.logsDir", "server.storage.tempDir"
] as const;

/**
 * Opens a tenant workspace's instance under layout v3: the layout under
 * `dataRoot` (the primary's host root) is initialized first, the tenant's root
 * is `<dataRoot>/workspaces/<workspaceId>`, and its storage is readied as the
 * primary's is. `instantiate` builds the instance (the host module applied);
 * it is given the root, `loadEnv: false`, the manager's custody and the IAM.
 *
 * Refuses a storage directory setting in the environment that would resolve
 * outside the tenant's root, since every tenant would then share it.
 */
type TenantInput = {
  workspaceId: string;
  heldKeys: HeldKeys;
  dataRoot: string;
  iam?: FluxIQOptions["iam"];
  clientGatewayTrustedClientStore?: FluxIQOptions["clientGatewayTrustedClientStore"];
  clientGatewayTrustAuthority?: FluxIQOptions["clientGatewayTrustAuthority"];
  clientGatewaySessionMetadata?: FluxIQOptions["clientGatewaySessionMetadata"];
  secretKeyPrincipalAuthority?: FluxIQOptions["secretKeyPrincipalAuthority"];
  secretKeyIdentityAuthority?: FluxIQOptions["secretKeyIdentityAuthority"];
  /** The server's key sessions, which prove an API key's session at each release of its person's model key. */
  secretKeySessions?: FluxIQOptions["secretKeySessions"];
  /**
   * The identity directory the tenant's people sign in through (the
   * platform's Identity Access). A person's own sign-in security reached
   * through this tenant (their authenticator, preferences, the capitals of
   * their name, their own sessions) acts there and only for them
   * (`IdentityAccessService.directory`); without it, it would act on the
   * tenant's own user store, where nobody signs in.
   */
  identityDirectory?: () => Promise<IdentityAccessService>;
  instantiate: (options: FluxIQOptions) => Promise<FluxIQ> | FluxIQ;
  env?: Readonly<Record<string, string | undefined>>;
  serverSettings?: ServerSettingsLayer;
};

export function createTenantFluxIQ(input: TenantInput & { existingOnly: true; beforeOpen(): boolean }): Promise<FluxIQ | null>;
export function createTenantFluxIQ(input: TenantInput & { existingOnly?: false }): Promise<FluxIQ>;
export async function createTenantFluxIQ(input: TenantInput & { existingOnly?: boolean; beforeOpen?: () => boolean }): Promise<FluxIQ | null> {
  const paths = fluxiqLayoutV3Paths(input.dataRoot);
  const layout = input.existingOnly ? paths : await initializeFluxIQLayoutV3(paths);
  const rootDir = fluxiqWorkspaceRootDir(layout, input.workspaceId);
  refuseSharedStorageSettings(rootDir, activeServerSettings(input.env ?? process.env, input.serverSettings));
  if (input.existingOnly) {
    if (input.beforeOpen?.() !== true) return null;
    const inspection = inspectFluxIQLayoutV3(paths);
    if (inspection.layout === "fresh") return null;
    if (inspection.layout !== "v3") throw new Error("workspaces.existing_layout_invalid");
    try {
      if (!(await stat(rootDir)).isDirectory()) return null;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
    // The manager owns deletion exclusion through construction; arbitrary external filesystem removal is outside this guarantee.
    if (input.beforeOpen?.() !== true) return null;
  } else {
    await mkdir(rootDir, { recursive: true });
  }
  const fluxiq = await input.instantiate({
    rootDir, loadEnv: false, heldKeys: input.heldKeys,
    secretKeyProtectionStoreId: input.workspaceId,
    ...(input.secretKeyPrincipalAuthority ? { secretKeyPrincipalAuthority: input.secretKeyPrincipalAuthority } : {}),
    ...(input.secretKeyIdentityAuthority ? { secretKeyIdentityAuthority: input.secretKeyIdentityAuthority } : {}),
    ...(input.secretKeySessions ? { secretKeySessions: input.secretKeySessions } : {}),
    ...(input.iam ? { iam: input.iam } : {}),
    ...(input.clientGatewayTrustAuthority ? { clientGatewayTrustAuthority: input.clientGatewayTrustAuthority } : {}),
    ...(input.clientGatewaySessionMetadata ? { clientGatewaySessionMetadata: input.clientGatewaySessionMetadata } : {}),
    ...(input.clientGatewayTrustedClientStore ? { clientGatewayTrustedClientStore: input.clientGatewayTrustedClientStore } : {})
  });
  await dropHeldUnlocksOnSignOut(input.secretKeyIdentityAuthority, input.heldKeys);
  try {
    // Before the instance serves anything, as the authority owner is set.
    if (input.identityDirectory) fluxiq.programs.identityAccess.directory.actOn(input.identityDirectory);
    await initializeFluxIQWebStorage(fluxiq);
  } catch (error) {
    try {
      await fluxiq.close({ mode: "evict" });
    } catch (closeError) {
      throw new AggregateError([error, closeError], "workspaces.tenant_open_failed");
    }
    throw error;
  }
  return fluxiq;
}

function refuseSharedStorageSettings(rootDir: string, server: ServerSettingsLayer): void {
  for (const name of STORAGE_DIRECTORY_SETTINGS) {
    const value = serverSetting<string>(name, server)?.trim();
    if (!value) continue;
    const relative = path.relative(rootDir, path.resolve(rootDir, value));
    if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
      throw new Error(`workspaces.shared_storage_refused: ${name} places storage outside the workspace root, which every workspace would share; unset it under the service profile`);
    }
  }
}

const subscribed = new WeakMap<IdentityAccessService, WeakSet<HeldKeys>>();

/**
 * A tenant's keys are held in the manager's custody, which outlives the
 * instance, while sign-out revokes the session on the platform identity. So
 * the custody listens to that identity's revocations itself: once per
 * (identity, custody), however often the tenant is opened, and for as long as
 * that identity lives. As Secret Keys does, it drops a session's unlock only
 * for the unlock's own user or an administrator.
 */
async function dropHeldUnlocksOnSignOut(authority: FluxIQOptions["secretKeyIdentityAuthority"], heldKeys: HeldKeys): Promise<void> {
  if (!authority) return;
  const identity = await authority();
  const known = subscribed.get(identity) ?? new WeakSet<HeldKeys>();
  subscribed.set(identity, known);
  if (known.has(heldKeys)) return;
  known.add(heldKeys);
  identity.subscribeSessionRevocation((sessionId, revoker) => {
    const held = heldKeys.session(sessionId);
    if (!held) return;
    if (!revoker.administrator && held.userId !== revoker.userId) return;
    heldKeys.revokeSession(sessionId);
  });
}
