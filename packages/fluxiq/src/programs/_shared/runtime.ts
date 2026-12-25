import { createHostSecretKeyProtection } from "../../platform/custody/keyring/index.ts";
import { authenticatedModelKeyPorts, callerModelKeyChoices, localSecretKeyUseAuthority, type SecretKeyPrincipalAuthority, type SecretKeySessionProof } from "./key-access/index.ts";
import { fluxNodeProjectAccess } from "./project-access/index.ts";
import type { SecretKeyHostProtection, SecretKeyUseAuthority } from "../secret-keys/index.ts";
import path from "node:path";
import { PAIRED_CLIENT_HOLDER_PREFIX } from "@fluxiq/contracts/platform";
import { ClientGatewayService, ClientGatewayCommandContext, type ClientGatewayCredentialCustody, type ClientGatewayCredentialHolder, type ClientGatewayTrustedClient, type ClientGatewayTrustedClientStore, type ClientGatewayTrustAuthority, type ClientGatewaySessionMetadataProvider } from "../../client-gateway/index.ts";
import type { JsonObject } from "../../core/index.ts";
import type { FluxIQHostPaths } from "../../framework/index.ts";
import { ClientGatewayRuntimeTransport, FileRuntimeStore, RuntimeService } from "../../runtime/index.ts";
import { AUTOMATION_STUDIO_PAIRED_CLIENT_SESSION_PREFIX } from "../../runtime/conversations/commands/index.ts";
import { AutomationStudioClientGatewayBridge, ownerProjectRecordingContext, automationStudioActivityHub, AutomationStudioHostLeaseScope, automationStudioActivityRunScope, automationStudioEvidenceBuildScope, AutomationStudioService, automationStudioSessionKeyProvider, createAutomationStudioSessionKeyProviderResolver } from "../../framework/automation-service/public/index.ts";
import { registerAutomationStudioApi } from "../automation-studio/index.ts";
import { panelAssistantOf } from "../automation-studio/api/panel-assistant/index.ts";
import { installPairedProjectFocus, relayOwnProjectActivity, relayProjectConversationChanges } from "../automation-studio/api/project-focus/index.ts";
import { automationStudioFixtureHostChatModel, panelAssistantFixtureHostModelSource, panelAssistantKeyModelSource } from "../../runtime/conversations/assistant/index.ts";
import { createAutomationStudioCallerKeyChatModel } from "../../runtime/llm/caller-key-chat/index.ts";
import { AutomationStudioModelAccessLedger, automationStudioModelAccessState, checkAutomationStudioModelKey, chooseAutomationStudioCallerModelKey } from "../../runtime/models/secrets/index.ts";
import { AutomationStudioChannelScope } from "../../framework/automation-service/environment/index.ts";
import { AutomationStudioGatewayTraceServicePools, createAutomationStudioGatewayTraceHost } from "../../runtime/recording/gateway-trace/wiring/index.ts";
import { automationStudioGatewayTraceAttemptRecordings } from "../../runtime/recording/gateway-trace/attempt-recording/index.ts";
import { resolveSettings, type ResolvedSettings, type SettingsFlatValues, type SettingsSourceValues } from "@fluxiq/contracts/settings";
import { SettingsBinding, type SettingsChange } from "../../framework/settings/index.ts";
import { resolveServerSettings, SERVER_FILE_REGISTRY } from "../../platform/server-settings/index.ts";
import { bindAutomationStudioServerSettings } from "../../runtime/run-settings/index.ts";
import { AutomationStudioOfflineSettingsPanelStore, automationStudioOfflineSettingsFor, type AutomationStudioOfflineSettingsChange, type AutomationStudioOfflineSettingValues } from "../../framework/automation-service/service/offline-settings/index.ts";
import type { AutomationStudioOfflineSettingsResolved } from "../../framework/automation-service/service/flow-recordings/index.ts";
import { createFluxNodeService, FLUXNODE_HELD_RUN_ALLOWANCE_MS, fluxNodeEnvironmentScopeOf, type FluxNodeService, type FluxNodeServiceSource } from "../../framework/automation-service/service/fluxnode/index.ts";
import { environmentScopeAllows } from "../../framework/environments/scope/index.ts";
import { AutomationStudioRuntimeBundles } from "../../runtime/automation-runtimes/index.ts";
import { automationStudioConversationEnvironmentsOf } from "../../runtime/conversations/fluxnodes/index.ts";
import type { Environment, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { automationStudioTaskAttemptsInFlight } from "../../framework/automation-service/service/answer-first/attempt-in-flight/index.ts";
import { AutomationStudioPersonHumanness } from "../../framework/automation-service/service/person-humanness/index.ts";
import { BackgroundTasksService, registerBackgroundTasksApi } from "../background-tasks/index.ts";
import { DatabaseManagerService, registerDatabaseManagerApi, SQLiteRepository } from "../database-manager/index.ts";
import { DeploymentSyncService, registerDeploymentSyncApi } from "../deployment-sync/index.ts";
import { DocsService, registerDocsApi } from "../docs/index.ts";
import { IdentityAccessService, registerIdentityAccessApi, type IdentityCredentialChangeSubscriber, type IdentitySessionEnd } from "../identity-access/index.ts";
import { ProductionRunnerService, registerProductionRunnerApi } from "../production-runner/index.ts";
import { registerRuntimeApi } from "../runtime-control/index.ts";
import { type HeldKeys, registerSecretKeysApi, secretKeyPairedHolderId, secretKeyPanelHolderId, secretKeySessionDigest, SecretKeysService, type SecretKeyCredentialHolder } from "../secret-keys/index.ts";
import { resolveFluxIQProfile } from "../../platform/profile/index.ts";
import { GlobalProgramApiRegistry } from "./api.ts";
import { registerPressGrantApi } from "./press-grant/index.ts";
import { installModelAccessPush, modelAccessLedgerStore, type GlobalProgramModelAccessChanges } from "./model-access/index.ts";
import { registerGlobalDocumentationGenerators } from "./docs-generators.ts";
import { createModelRouterSymbolicCompleter, createProgramModelRouterBridge } from "./model-router-bridge.ts";
import { createGlobalProgramSymbolicHost } from "./symbolic-host-bridge.ts";
import type { ProgramApiIamOptions } from "./iam/index.ts";
import { ProgramJsonStore, programDataFile } from "../../framework/persistence/program-state/storage.ts";
import { AutomationStudioHostLeaseAuthority } from "../../runtime/project-agents/host-resources/index.ts";

export type GlobalProgramRuntime = {
  api: GlobalProgramApiRegistry;
  automationStudio: AutomationStudioService;
  clientGateway: ClientGatewayService;
  automationStudioClientGateway: AutomationStudioClientGatewayBridge;
  backgroundTasks: BackgroundTasksService;
  databaseManager: DatabaseManagerService;
  deploymentSync: DeploymentSyncService;
  docs: DocsService;
  identityAccess: IdentityAccessService;
  productionRunner: ProductionRunnerService;
  runtime: RuntimeService;
  secretKeys: SecretKeysService;
  /** Says "a person's model access may have changed", naming nothing; the panel's change stream reads it from here (t928). */
  modelAccessChanges: GlobalProgramModelAccessChanges;
  /**
   * This runtime's one FluxNode service, over its Automation Studio (t1114 B5): what the panel's
   * FluxNode API mount (`/api/fluxnode/v1`) serves to signed-in people and paired clients, each as
   * that person. Never make a second one over the same Automation Studio. Closed with the runtime.
   */
  fluxNodes: FluxNodeService;
  /** The panel's layers of the two offline settings (t1114 I-7), and what an attempt in a project resolves them to. */
  offlineSettings: GlobalProgramOfflineSettings;
  /** The unified settings facade (settings plan, E7): server layer, panel workspace/project layers, and resolved effective values. */
  settings: GlobalProgramSettings;
  /**
   * Removes what this runtime attached to process-wide or longer-lived state
   * (its activity-hub subscription, and the IAM, identity and catalogue change
   * listeners of its paired project authority, the host's identity among
   * them), so a closed instance is not kept reachable or fed another
   * workspace's events, and ends the model-access ledger's use of its store,
   * so no read or write of it starts once the instance is closing (t928).
   * Idempotent; `FluxIQ.close()` calls it (t808).
   */
  detach(): void;
  /**
   * Settles once every store read or write this runtime started has ended; none
   * starts after `detach`. `FluxIQ.close()` awaits it before closing program
   * state's connections, so no write lands on a closed store (t928).
   */
  settled(): Promise<void>;
  /** What keeps this runtime busy now, read without touching storage or starting anything; a workspace manager never evicts a busy one (t813). */
  activity(): GlobalProgramRuntimeActivity;
};

/**
 * The panel's own layers of the two offline settings (t1114 I-7): one pair for the workspace and
 * one per project, set by a person in the panel; `resolvedFor` is what an attempt in that project
 * resolves every layer to (the server's value and a caller's layers included).
 */
export type GlobalProgramOfflineSettings = {
  workspace(): Promise<AutomationStudioOfflineSettingValues>;
  project(projectId: string): Promise<AutomationStudioOfflineSettingValues>;
  setWorkspace(change: AutomationStudioOfflineSettingsChange): Promise<AutomationStudioOfflineSettingValues>;
  setProject(projectId: string, change: AutomationStudioOfflineSettingsChange): Promise<AutomationStudioOfflineSettingValues>;
  resolvedFor(projectId: string): Promise<AutomationStudioOfflineSettingsResolved>;
};

/**
 * The unified settings facade for the panel (settings plan, E7): reads the bound server layer,
 * reads and updates the workspace and project layers in `SettingsPanelStore`, and resolves every
 * registered setting to its effective value with `setBy` and `from`.
 */
export type GlobalProgramSettings = {
  server(): SettingsSourceValues;
  workspace(): Promise<SettingsFlatValues>;
  project(projectId: string): Promise<SettingsFlatValues>;
  setWorkspace(change: SettingsChange): Promise<SettingsFlatValues>;
  setProject(projectId: string, change: SettingsChange): Promise<SettingsFlatValues>;
  resolvedFor(projectId?: string): Promise<ResolvedSettings>;
};

/**
 * The work in flight in one runtime. Every count is zero when it is idle.
 *
 * - `openProjectDatabases`: Automation Studio project databases open. A run
 *   and a build hold theirs for as long as they work, so this is how one is
 *   seen; any other project operation holds one for its own length, and the
 *   pool closes an idle one within a second.
 * - `backgroundTasksRunning`: background task runs not yet settled.
 * - `backgroundTasksScheduled`: tasks outside the built-in `maintenance` queue
 *   that a person turned on with an interval through this runtime.
 * - `openGatewaySessions`: client gateway sessions not disconnected.
 * - `taskAttemptsInFlight`: answer-first task attempts entered and not yet ended. An
 *   attempt can wait a long time holding nothing (a person's answer, a provider's
 *   backoff), with no project database open and its gateway session gone, so this is
 *   the count that says it is still working, whether or not tracing is on.
 */
export type GlobalProgramRuntimeActivity = {
  openProjectDatabases: number;
  backgroundTasksRunning: number;
  backgroundTasksScheduled: number;
  openGatewaySessions: number;
  taskAttemptsInFlight: number;
};

/** How a program runtime is built; each field is optional, and absent means today's local behaviour. */
export type GlobalProgramRuntimeOptions = {
  modelProvidersEnabled?: boolean;
  secretKeyHostProtection?: SecretKeyHostProtection;
  secretKeyProtectionStoreId?: string;
  secretKeyPrincipalAuthority?: SecretKeyPrincipalAuthority;
  secretKeyIdentityAuthority?: () => Promise<IdentityAccessService>;
  /**
   * The host's key sessions (`fluxiq/platform`'s `KeySessionService`), read at each use: they prove again, at every
   * model-key release, a person who acts through an API key's session (a FluxNode run started with an `api-key`
   * credential), so that person's own key pays. Absent (a host that issues no key sessions), every key session is
   * refused a key.
   */
  secretKeySessions?: SecretKeySessionProof["sessions"];
  /**
   * The managed hosts the runtime's one FluxNode service runs on (`fluxiq dev --hosts`), made from the runtime's own
   * client gateway and Automation Studio once they exist, for the active domain. Called once, and only when the runtime
   * has an active domain; absent, or answering nothing, runs use no pool. The caller owns the pool and closes it after
   * the service has drained.
   */
  fluxNodeHosts?: ((parts: { gateway: ClientGatewayService; automationStudio: AutomationStudioService; domainId: string }) => FluxNodeServiceSource["hosts"]) | undefined;
  /**
   * The process's runtime-bundle registry (`fluxiq.runtimeBundles`), which the FluxNode service and the chat's work
   * read to find the environment a runtime names. Never a registry made for them; absent (a runtime built on its own),
   * every run is in the bound environment.
   */
  runtimeBundles?: AutomationStudioRuntimeBundles | undefined;
  /**
   * The registered environments, by the runtime each serves, so a FluxNode's scope and start are checked against its
   * environment before anything starts (T1). Absent, nothing is checked; given, every refusal fails closed.
   */
  fluxNodeEnvironments?: { environmentOf(runtime: string): Environment | undefined; viewOf?(runtime: string): EnvironmentView | undefined; governs?(runtime: string | undefined): boolean } | undefined;
  /** Mandatory persistence supplied by a multi-tenant host; local instances retain their JSON default. */
  clientGatewayTrustedClientStore?: ClientGatewayTrustedClientStore;
  clientGatewayTrustAuthority?: ClientGatewayTrustAuthority;
  clientGatewaySessionMetadata?: ClientGatewaySessionMetadataProvider;
  /**
   * Key custody that outlives this runtime (a workspace manager's entry), so
   * evicting an idle instance does not lock its users' keys. Absent, Secret
   * Keys holds its own and every unlock ends when the instance closes.
   */
  heldKeys?: HeldKeys | undefined;
  /**
   * How the registry decides. `profile` defaults to the server's
   * `server.profile` setting (`local` when unset), so a local or self-hosted install decides
   * as it always has; `service` decides by the policies `source` attaches and
   * records each decision in `audit`.
   */
  iam?: ProgramApiIamOptions | undefined;
  /**
   * The server's own layer of every setting: the self-host settings file's values (settings plan,
   * E3). It is bound to this runtime's service and to the process, whose last runtime given one
   * stands. Absent, this runtime's server layer is empty and the process's is left as it is.
   */
  serverSettings?: SettingsSourceValues | undefined;
};

/** How long the gateway keeps an ended session under `service`; other profiles keep the default. */
const SERVICE_ENDED_SESSION_MAX_AGE_MS = 3_600_000;

export function createGlobalProgramRuntime(paths?: FluxIQHostPaths, options: GlobalProgramRuntimeOptions = {}): GlobalProgramRuntime {
  const iamProfile = options.iam?.profile ?? resolveFluxIQProfile(process.env);
  const modelProvidersEnabled = options.modelProvidersEnabled !== false;
  const storageLayoutVersion = paths && path.basename(paths.config) === "config.json" ? 2 : 1;
  const storageOptions = paths ? { dataDir: paths.data } : {};
  const secretKeysRepository = paths ? new SQLiteRepository({ rootDir: paths.databases, kind: SecretKeysService.storeKind, layoutVersion: storageLayoutVersion }) : undefined;
  // What brings a person's unlock back with no password: ciphertext only, opened by a paired browser's credential or a panel session's cookie.
  const credentialUnlockRepository = paths ? new SQLiteRepository({ rootDir: paths.databases, kind: SecretKeysService.credentialUnlockStoreKind, layoutVersion: storageLayoutVersion, secureDelete: true }) : undefined;
  let useAuthority: SecretKeyUseAuthority = async () => null;
  const secretKeys = new SecretKeysService({
    hostProtection: options.secretKeyHostProtection ?? createHostSecretKeyProtection({ profile: iamProfile, ...(paths ? { rootDir: paths.fluxiq } : {}), ...(process.env.FLUXIQ_SECRET_KEYS_KEYRING_FILE ? { keyringFile: process.env.FLUXIQ_SECRET_KEYS_KEYRING_FILE } : {}) }),
    protectionStoreId: options.secretKeyProtectionStoreId ?? options.iam?.workspaceId ?? "workspace-main",
    useAuthority: (input) => useAuthority(input), ...(secretKeysRepository ? { repository: secretKeysRepository } : {}), ...(credentialUnlockRepository ? { credentialUnlockRepository } : {}), ...(options.heldKeys ? { heldKeys: options.heldKeys } : {}) });
  // Client gateway traces (traces and offline trials, P2, D11): `server.gatewayTrace`
  // in the server's settings file, off in every product deployment, so no episodes are built for builds, trials and runs.
  // The gateway is still handed a source: every exploring or repairing
  // answer-first attempt is recorded for its Flow whatever this switch says
  // (t1114 B10a, `runtime/recording/gateway-trace/attempt-recording/`), and
  // the person's settings alone turn that off. The Lab turns tracing on for
  // every Core it starts, and an attempt then records into the build's own
  // traced episode, so nothing is recorded twice. On, the episodes
  // write through the service's own per-project pool, asked for only when an
  // episode opens (the service is built below).
  const gatewayTrace = createAutomationStudioGatewayTraceHost({
    enabled: resolveServerSettings(options.serverSettings)["server.gatewayTrace"]?.value === true,
    pool: () => AutomationStudioGatewayTraceServicePools.of(automationStudio)
  });
  const automationStudio: AutomationStudioService = new AutomationStudioService(paths && storageLayoutVersion === 2
      ? {
        storageRootDir: paths.recordings,
        customNodeRootDir: path.join(paths.domainPrograms, "automation-studio", "nodes")
      }
    : storageOptions);
  const trustedClientTtlMs = positiveNumber(process.env.FLUXIQ_CLIENT_GATEWAY_TRUST_TTL_MS);
  const clientGateway = new ClientGatewayService({
    datasetCaptures: {
      available: () => automationStudio.runDatasets.datasetCaptureWriters.available,
      owner: ({ context }) => {
        if (context) {
          if (automationStudio.commandExecution.owns(context)) return automationStudio.commandExecution.captureOwner(context);
          const owner = ClientGatewayCommandContext.owner(context);
          return { projectId: owner.projectId, runId: owner.runId, attemptId: owner.attemptId };
        }
        const build = automationStudioEvidenceBuildScope();
        const run = automationStudioActivityRunScope();
        if (build) return { projectId: build.projectId, ...(run?.projectId === build.projectId ? { runId: run.runId } : {}) };
        return run;
      },
      open: (scope) => automationStudio.runDatasets.datasetCaptureWriters.open(scope)
    },
    resolveCommandLedger: context => automationStudio.commandExecution.owns(context) ? automationStudio.commandExecution.resolve(context) : automationStudio.commandContexts.resolve(context),
    // The run a command is sent from, so a result that comes after Core stopped waiting is put on that run (C8).
    commandOwner: automationStudioActivityRunScope,
    // The host lease a command is sent under, stamped on it; a stale or foreign one is refused unsent (automation-project-agents-plan).
    hostLease: AutomationStudioHostLeaseAuthority.for(automationStudio).gatewaySource,
    // The channel scope a command is sent and a session list read from: an offline run's work sees and reaches only its own sessions, and live work never sees those (traces and offline trials, P1). No scope is entered yet, so every caller is live.
    channelScope: AutomationStudioChannelScope.gatewaySource,
    // The trace the dispatching async context records into: what the gateway sends and receives for a build, trial or run goes into that episode's trace when tracing is on (traces and offline trials, P2, D8), and an exploring or repairing attempt's goes into its Flow recording when no traced episode holds it (t1114 B10a), whatever the tracing switch says.
    trace: automationStudioGatewayTraceAttemptRecordings.gatewaySource(gatewayTrace.source),
    enabled: process.env.FLUXIQ_CLIENT_GATEWAY_ENABLED !== "false",
    ...(options.clientGatewayTrustedClientStore
      ? { trustedClientStore: options.clientGatewayTrustedClientStore }
      : paths ? { trustedClientStore: createClientGatewayTrustedClientStore(paths.data) } : {}),
    credentialCustody: secretKeysCredentialCustody(secretKeys),
    ...(options.clientGatewayTrustAuthority ? { trustAuthority: options.clientGatewayTrustAuthority } : {}),
    ...(options.clientGatewaySessionMetadata ? { sessionMetadata: options.clientGatewaySessionMetadata } : {}),
    ...(trustedClientTtlMs ? { trustedClientTtlMs } : {}),
    ...(iamProfile === "service" ? { endedSessionMaxAgeMs: SERVICE_ENDED_SESSION_MAX_AGE_MS } : {}),
    ...(process.env.FLUXIQ_PUBLIC_CLIENT_WS_URL ? { publicUrl: process.env.FLUXIQ_PUBLIC_CLIENT_WS_URL } : {})
  });
  const automationStudioClientGateway = new AutomationStudioClientGatewayBridge({ gateway: clientGateway, automationStudio });
  // A late action result is put on its run's evidence and never applied. The write is awaited, so a failed one is audited by the gateway (`command.late_result_unrecorded`), never left unhandled.
  clientGateway.onLateActionResult(async (late) => {
    await automationStudio.lateActionResults.record(late);
  });
  // What a build or run is doing reaches the paired clients of its project that asked for it (`server.activity`), never queued.
  // The hub is process-wide, so only this instance's own projects' activity is handed to its gateway (a hosted process
  // runs one runtime per tenant), and the subscription is removed by `detach` when the instance closes (t808).
  const stopActivity = relayOwnProjectActivity({
    hub: automationStudioActivityHub,
    projects: automationStudio.projects.held,
    publish: (activity) => { clientGateway.publishActivity(activity, { projectId: activity.subject.projectId }); }
  });
  const backgroundTasksRepository = paths ? new SQLiteRepository({ rootDir: paths.databases, kind: "background.tasks", layoutVersion: storageLayoutVersion }) : undefined;
  const identityUsersRepository = paths ? new SQLiteRepository({ rootDir: paths.databases, kind: "identity.users", layoutVersion: storageLayoutVersion }) : undefined;
  const backgroundTasks = new BackgroundTasksService(backgroundTasksRepository ? { repository: backgroundTasksRepository } : {});
  const databaseManager = new DatabaseManagerService(storageOptions);
  const deploymentSync = new DeploymentSyncService(undefined, paths ? { ...storageOptions, rootDir: paths.root } : storageOptions);
  const docsRootDir = paths ? path.join(paths.root, "docs") : undefined;
  const runtimeDocsRootDir = paths ? path.join(paths.cache ?? path.join(paths.fluxiq, "cache"), "docs") : undefined;
  const docs = new DocsService(paths ? {
    ...storageOptions,
    docsRootDir: docsRootDir!,
    generatedRootDir: runtimeDocsRootDir!,
    allowedSourceRootDirs: [docsRootDir!, runtimeDocsRootDir!]
  } : storageOptions);
  // Identity Access takes its credential-change subscribers only at construction, so Secret Keys is built first.
  const identityAccess: IdentityAccessService = new IdentityAccessService({
    repository: identityUsersRepository,
    credentialChangeSubscribers: [secretKeysCredentialChangeSubscriber(secretKeys)],
    // End panel custody and pending approvals by digest, including after restart.
    // An independently authenticated client is not locked by ordinary panel logout.
    sessionEndSubscribers: [async (end: IdentitySessionEnd) => {
      // Told before they are deleted, so what is ending does not count as live.
      const liveSessionDigests = new Set((await identityAccess.snapshot()).sessions.map((session) => session.id).filter((digest) => !end.digests.includes(digest)));
      const shared = { revokerUserId: end.revoker.userId, administrator: end.revoker.administrator, liveSessionDigests };
      if (end.wholeUserId) await secretKeys.credentialUnlocks.sessionEnded({ digest: null, wholeUserId: end.wholeUserId, ...shared });
      for (const digest of end.digests) await secretKeys.credentialUnlocks.sessionEnded({ digest, ...shared });
    }]
  });
  // A revoked session's unlock goes with it: a sign-out, an administrator's
  // revoke (by raw id or by the digest the panel lists), `revokeUserSessions`
  // and `deleteUser` each tell Secret Keys the raw id and who revoked it, and
  // Secret Keys drops the unlock only for its own user or an administrator.
  identityAccess.subscribeSessionRevocation((sessionId, revoker) => {
    secretKeys.credentialUnlocks.noteSessionEnded(sessionId, revoker.passwordChanged === true);
    secretKeys.revokeSessionUnlock(sessionId, revoker);
  });
  // The registry, not each handler, asks for the operator's PIN before a
  // `destructive` endpoint runs, so it is built once Identity Access exists.
  const api = new GlobalProgramApiRegistry({ identityAccess, iam: { ...options.iam, profile: iamProfile } });
  useAuthority = localSecretKeyUseAuthority({
    identity: identityAccess, gateway: clientGateway, keys: secretKeys, api, ...(options.secretKeyPrincipalAuthority ? { resolvePrincipal: options.secretKeyPrincipalAuthority } : {}),
    // A key session is proved through the host's key sessions, for this workspace, as a person of the directory people sign in to.
    ...(options.secretKeySessions ? { keySessions: { sessions: options.secretKeySessions, workspaceId: options.iam?.workspaceId ?? "workspace-main", people: options.secretKeyIdentityAuthority ?? (async () => identityAccess) } } : {})
  });
  // Each model use retains its authenticated caller and gets a one-use key
  // authorization with current authority rechecked at consumption. The Flow's
  // explicit key, provider and model remain binding.
  // Only a holder the host stands behind is handed a person's key: an active trusted client of theirs, or a live session of theirs. A row in the store proves neither.
  secretKeys.credentialUnlocks.bindVouch(async ({ holderId, holderKind, userId }) => {
    if (holderKind === "paired-client") return holderId.startsWith(PAIRED_CLIENT_HOLDER_PREFIX) && await clientGateway.vouchesForClient(holderId.slice(PAIRED_CLIENT_HOLDER_PREFIX.length), userId);
    return (await identityAccess.snapshot()).sessions.some((session) => session.userId === userId && secretKeyPanelHolderId(session.id) === holderId);
  });
  // Legacy credential material may be migrated from this exact caller for saved-key availability.
  const pairedUnlockOf = (userId: string, actorSessionId: string): string | null => {
    const trustedClientId = clientGateway.trustedClientIdOf(actorSessionId.slice(AUTOMATION_STUDIO_PAIRED_CLIENT_SESSION_PREFIX.length));
    return trustedClientId ? secretKeys.holdingSession(secretKeys.credentialUnlocks.heldHandleFor(secretKeyPairedHolderId(trustedClientId)), userId) : null;
  };
  /** The independently authenticated holder for legacy credential-material lookup. */
  const holderOf = (callerSessionId: string | null | undefined): { holderId?: string } => {
    if (callerSessionId?.startsWith(PAIRED_CLIENT_HOLDER_PREFIX)) {
      const holderId = secretKeys.credentialUnlocks.holderIdOfHandle(callerSessionId);
      return holderId ? { holderId } : {};
    }
    if (!callerSessionId?.startsWith(AUTOMATION_STUDIO_PAIRED_CLIENT_SESSION_PREFIX)) return {};
    const trustedClientId = clientGateway.trustedClientIdOf(callerSessionId.slice(AUTOMATION_STUDIO_PAIRED_CLIENT_SESSION_PREFIX.length));
    return trustedClientId ? { holderId: secretKeyPairedHolderId(trustedClientId) } : {};
  };
  const sessionKeyPorts = authenticatedModelKeyPorts(secretKeys, clientGateway);
  // The key a person's model call uses decides its provider and model (t924): their own saved choice, then
  // the workspace's Settings choice when it may serve them, else their own newest model key (t928). The chat,
  // a Flow call naming no provider, the model-access state and the panel assistant all choose through
  // `chooseAutomationStudioCallerModelKey`, fed per caller by `callerModelKeyChoices`.
  const keyChoices = callerModelKeyChoices({ keys: secretKeys, ports: sessionKeyPorts });
  // How the last model call or free check on each key went, for the model-access state clients read; this instance's
  // own, kept beside its other program state so a refused or empty key still reads that way after a restart (t928).
  // It reads that state only when model access is first asked or an outcome first noted, and `detach` closes it.
  const modelAccessLedger = new AutomationStudioModelAccessLedger(Date.now, paths ? modelAccessLedgerStore(paths.data) : undefined);
  // A person's model access from the keys a snapshot read for them, once the stored outcomes are read back.
  const modelAccessOf = async (userId: string, snapshot: Pick<Parameters<typeof automationStudioModelAccessState>[0], "keys">) => {
    await modelAccessLedger.whenLoaded();
    return automationStudioModelAccessState({ keys: snapshot.keys, userId, preferred: await keyChoices.preferred(), ownKeyId: await keyChoices.ownKeyId(userId), ledger: modelAccessLedger });
  };
  const resolveSessionProvider = modelProvidersEnabled ? createAutomationStudioSessionKeyProviderResolver({
    ports: sessionKeyPorts,
    flowSecretKeyId: ({ projectId, flowId }) => flowSecretKeyId(automationStudio, projectId, flowId)
  }) : undefined;
  if (resolveSessionProvider) automationStudio.bindLlmExecutionProvider(async (request) => {
    const flow = await automationStudio.getFlow(request.projectId, request.flowId);
    const metadata = { ...flow.metadata, ...request.metadata };
    const key = typeof metadata.llmSecretKeyId === "string" ? await secretKeys.getKeySummary(metadata.llmSecretKeyId) : undefined;
    // `host` is the stored choice of no provider in particular (every new Flow carries it), as the resolver reads it,
    // so it names none here either; read as a provider, it kept every such Flow from the person's own key (t928).
    const namedProvider = (value: unknown): string | undefined => typeof value === "string" && value && value !== "host" ? value : undefined;
    let providerId = namedProvider(request.providerId) ?? namedProvider(metadata.llmProvider)
      ?? (key ? automationStudioSessionKeyProvider(key) : undefined);
    let modelId = request.modelId ?? (typeof metadata.llmModel === "string" ? metadata.llmModel : undefined)
      ?? (typeof key?.metadata?.model === "string" && key.metadata.model ? key.metadata.model : undefined);
    // A Flow that names neither uses the provider and model of the key the person's calls use, not the
    // process-wide default model's provider, which would look only for a key of that provider (t924). That key
    // may be one another person lent the workspace (t928); it is released as its holder's, and Secret Keys
    // checks both consents (chosen for the workspace, offered by its holder) on each release.
    let lentKey: { keyId: string; ownerUserId: string } | undefined;
    if (!providerId && !modelId && request.caller) {
      const userId = request.caller.actorUserId;
      const choice = chooseAutomationStudioCallerModelKey({ keys: (await sessionKeyPorts.snapshot()).keys, userId, preferred: await keyChoices.preferred(), ownKeyId: await keyChoices.ownKeyId(userId) });
      if (choice.ok) {
        providerId = choice.provider;
        modelId = choice.model;
        if (choice.keyOwnerUserId) lentKey = { keyId: choice.key.id, ownerUserId: choice.keyOwnerUserId };
      }
    }
    return resolveSessionProvider({ ...request, metadata, ...(lentKey ? { lentKey } : {}), ...(providerId ? { providerId } : {}), ...(modelId ? { modelId } : {}) });
  });
  // A chat reads each message with the provider of the key the sender's call uses, chosen per call and
  // released to the sender's authenticated principal. It was bound to the default model's provider at
  // startup, so a saved Anthropic key was never looked at and every chat said no key existed (t924).
  // On the e2e fixture host alone (its marker AND FLUXIQ_E2E_SCRIPTED_ASSISTANT) it reads from the scripted
  // assistant's script instead, which hands a scripted message to the panel's tools (t1095).
  if (modelProvidersEnabled) automationStudio.conversations.bindModel(automationStudioFixtureHostChatModel({ rootDir: paths?.root, env: process.env, fallback: createAutomationStudioCallerKeyChatModel({
    ports: sessionKeyPorts, preferred: keyChoices.preferred, ownKeyId: keyChoices.ownKeyId, ledger: modelAccessLedger
  }) }));
  const productionRunner = new ProductionRunnerService(undefined, storageOptions);
  const runtime = new RuntimeService(paths ? { store: new FileRuntimeStore({ rootDir: path.join(paths.artifacts ?? path.join(paths.fluxiq, "artifacts"), "runtime") }) } : {});
  const clientGatewayTransport = new ClientGatewayRuntimeTransport({ gateway: clientGateway });
  runtime.registerTransport(clientGatewayTransport);
  automationStudio.bindRuntimeService(runtime);
  // A run whose request carried no starting humanness starts from the person's own stored value (W2, t898).
  AutomationStudioPersonHumanness.bind(automationStudio, (userId) => identityAccess.preferences.startingHumanness(userId));
  // The server's own layer (its settings file), and the panel's workspace and project layers, kept beside the workspace's other records.
  const offlinePanel = new AutomationStudioOfflineSettingsPanelStore({ repository: paths ? new SQLiteRepository({ rootDir: paths.databases, kind: AutomationStudioOfflineSettingsPanelStore.kind, layoutVersion: storageLayoutVersion }) : undefined, registry: SERVER_FILE_REGISTRY });
  SettingsBinding.bind(automationStudio, { server: options.serverSettings, panel: offlinePanel });
  if (options.serverSettings) bindAutomationStudioServerSettings(options.serverSettings);
  const offlineSettings: GlobalProgramOfflineSettings = {
    workspace: () => offlinePanel.workspace(),
    project: (projectId) => offlinePanel.project(projectId),
    setWorkspace: (change) => offlinePanel.setWorkspace(change),
    setProject: (projectId, change) => offlinePanel.setProject(projectId, change),
    resolvedFor: (projectId) => automationStudioOfflineSettingsFor(automationStudio, projectId)
  };
  const settings: GlobalProgramSettings = {
    server: () => SettingsBinding.of(automationStudio).server,
    workspace: () => SettingsBinding.of(automationStudio).panel.workspace(),
    project: (projectId) => SettingsBinding.of(automationStudio).panel.project(projectId),
    setWorkspace: (change) => SettingsBinding.of(automationStudio).panel.setWorkspace(change),
    setProject: (projectId, change) => SettingsBinding.of(automationStudio).panel.setProject(projectId, change),
    resolvedFor: async (projectId) => {
      const { server, panel } = SettingsBinding.of(automationStudio);
      const workspace = await panel.workspace();
      const project = projectId === undefined ? undefined : await panel.project(projectId);
      return resolveSettings({
        registry: SERVER_FILE_REGISTRY,
        layers: {
          server,
          workspace: { values: workspace },
          ...(project === undefined ? {} : { project: { values: project } })
        }
      });
    }
  };
  // The process's one FluxNode service (t1114 B5, I-2), beside the Automation Studio it runs on, for the active domain.
  // `runtimes` is the process's own runtime-bundle registry (`fluxiq.runtimeBundles`, I-4), never a new one, and the
  // environment scope is bound from the registered environments (T1). Nothing is read until the first call. The chat's
  // work runs through it too: bound last, below (I-10).
  // A server with managed hosts (`fluxiq dev --hosts`) gives this one service its pool; it never builds a second service.
  const modelRouter = createProgramModelRouterBridge({ secretKeys, sessionKeyPorts, databasesDir: paths?.databases });
  const fluxNodeHosts = paths?.domainId ? options.fluxNodeHosts?.({ gateway: clientGateway, automationStudio, domainId: paths.domainId }) : undefined;
  const symbolicHost = createGlobalProgramSymbolicHost({ paths, clientGateway, transport: clientGatewayTransport, runtimeBundles: options.runtimeBundles, fluxNodeEnvironments: options.fluxNodeEnvironments, llmCompleter: createModelRouterSymbolicCompleter(modelRouter.service) });
  const fluxNodes = createFluxNodeService({
    service: automationStudio,
    domainId: paths?.domainId ?? null,
    // A person names as a run's or a Flow's home only a project the panel's own decision lets them read.
    projectAccess: fluxNodeProjectAccess({ api, identity: options.secretKeyIdentityAuthority ?? (async () => identityAccess) }),
    clientGateway,
    clientGatewayBridge: automationStudioClientGateway,
    ...(symbolicHost ? { symbolic: symbolicHost } : {}),
    ...(fluxNodeHosts ? { hosts: fluxNodeHosts } : {}),
    // A server several people share takes its place back from a run held past its allowance, and the run parks (t1131 H-3).
    // A local one keeps holding: the browser is the person's own, and nobody else waits for the place.
    ...(iamProfile === "local" ? {} : { heldRunAllowanceMs: FLUXNODE_HELD_RUN_ALLOWANCE_MS }),
    ...(options.runtimeBundles ? { runtimes: options.runtimeBundles } : {}),
    ...(options.fluxNodeEnvironments ? { environmentScope: fluxNodeEnvironmentScopeOf<Environment>(options.fluxNodeEnvironments, environmentScopeAllows) } : {})
  });
  let fluxNodesClosed: Promise<void> | undefined;
  let symbolicClosed: Promise<void> | undefined;
  let modelRouterClosed: Promise<void> | undefined;
  // A local engine keeps a client's own recording in the FluxNodes project when the client names none, so a FluxNode run
  // with no home can take it as evidence. A host that serves people installs its own provider over this one.
  if (iamProfile === "local" && fluxNodes.recordingHome) automationStudioClientGateway.setClientRecordingContextProvider(ownerProjectRecordingContext(fluxNodes.recordingHome));

  if (paths) {
    databaseManager
      .registerRepository("identity.users", identityUsersRepository!)
      .registerRepository(SecretKeysService.storeKind, secretKeysRepository!)
      .registerRepository(SecretKeysService.credentialUnlockStoreKind, credentialUnlockRepository!)
      .registerRepository("background.tasks", backgroundTasksRepository!)
      .registerRepository("deployment.targets", new SQLiteRepository({ rootDir: paths.databases, kind: "deployment.targets", layoutVersion: storageLayoutVersion }))
      .registerRepository("production.targets", new SQLiteRepository({ rootDir: paths.databases, kind: "production.targets", layoutVersion: storageLayoutVersion }));

    docs.registerSource({
      id: "framework-docs",
      title: "Authored Documentation",
      rootDir: docsRootDir!,
      scope: "framework"
    });
    docs.registerSource({
      id: "runtime-docs",
      title: "Runtime Snapshot",
      rootDir: runtimeDocsRootDir!,
      scope: "program"
    });

    backgroundTasks.register({
      id: "docs.rebuild",
      name: "Rebuild Documentation Cache",
      queue: "maintenance",
      enabled: true,
      schedule: "Every 24 hours",
      intervalMs: 86_400_000,
      nextRunAtMs: Date.now() + 86_400_000,
      metadata: { programId: "docs" }
    }, async () => {
      const snapshot = await docs.rebuild();
      return { pages: snapshot.pages.length, sources: snapshot.sources.length };
    });

  }

  registerAutomationStudioApi(api, automationStudio, identityAccess, automationStudioClientGateway, clientGateway);
  // What decides a paired client's project focus and each activity it is sent, reading people where the paired
  // program route does: the host's identity when it supplies one (a tenant's people live in its platform's), else
  // this instance's own (`server/program-route/`, `identityAuthority`; the web host passes that same identity here).
  // Installed again at each change of what it decides from; those listeners go with the instance (`detach`).
  const stopProjectFocus = installPairedProjectFocus({ registry: api, service: automationStudio, identity: options.secretKeyIdentityAuthority ?? (async () => identityAccess), clientGateway });
  // Each committed change of one of this instance's project chats reaches its gateway by id and project only, which tells
  // the paired clients whose person may read that chat (`server.conversation_changed`), so their chats stop re-reading on
  // a timer. The signals are this runtime's own, so another tenant's never arrive; removed by `detach`.
  const stopConversationPush = relayProjectConversationChanges({
    signals: automationStudio.conversations.signals,
    publish: (change) => { clientGateway.conversationPush.publish(change); }
  });
  // The panel-wide assistant answers each person with the key their calls use
  // (their own saved choice, else the key chosen in Settings, by default the
  // first key entered), released per call to the signed-in person, and
  // spends within the per-message allowance set beside it. On the e2e fixture
  // host alone (its marker file AND FLUXIQ_E2E_SCRIPTED_ASSISTANT) it replays a
  // script instead; anywhere else the key binding stands.
  if (modelProvidersEnabled) {
    const keyModelSource = panelAssistantKeyModelSource({ resolveAssistant: keyChoices.assistantKeyFor, keyPorts: sessionKeyPorts });
    panelAssistantOf(api)?.bindModelSource(panelAssistantFixtureHostModelSource({ rootDir: paths?.root, env: process.env, fallback: keyModelSource }))
      .bindSettings({ allowanceUsd: () => secretKeys.modelKeys.assistantAllowance(), setAllowanceUsd: (usd) => secretKeys.modelKeys.setAssistantAllowance(usd) });
  }
  registerBackgroundTasksApi(api, backgroundTasks);
  registerDatabaseManagerApi(api, databaseManager, identityAccess);
  registerDeploymentSyncApi(api, deploymentSync);
  registerDocsApi(api, docs);
  registerIdentityAccessApi(api, identityAccess);
  registerPressGrantApi(api);
  registerSecretKeysApi(api, secretKeys, options.secretKeyIdentityAuthority ?? identityAccess, (actor) => ({
    sessionId: actor.sessionId.startsWith(AUTOMATION_STUDIO_PAIRED_CLIENT_SESSION_PREFIX) ? pairedUnlockOf(actor.userId, actor.sessionId) : secretKeys.holdingSession(actor.sessionId, actor.userId) ?? secretKeys.unlockedSessionFor(actor.userId),
    ...holderOf(actor.sessionId)
  }), async (actor, snapshot) => await modelAccessOf(actor.userId, snapshot), modelProvidersEnabled ? {
    // The free check of a model key's value (t928), asked BEFORE the value is stored (t950): the provider says whether
    // it takes the key, with no model call. A refused key is never stored; any other verdict is the stored key's last
    // outcome, under the value version the state reads, until a call says otherwise.
    probe: async ({ provider, value, baseUrl, accountId, apiKind }) => {
      const verdict = await checkAutomationStudioModelKey({ provider, value, baseUrl, accountId, apiKind });
      if (verdict.outcome === "answered" && verdict.discoveredModels && verdict.discoveredModels.length > 0) {
        await modelRouter.service.recordDiscoveredModels(provider, verdict.discoveredModels).catch(
          /* best-effort: key check still succeeds if router discovery cache write fails */ () => undefined
        );
      }
      return verdict;
    },
    record: ({ id, lastRotatedAtMs }, verdict) => { modelAccessLedger.noteCheck({ id, updatedAtMs: lastRotatedAtMs, lastRotatedAtMs }, verdict); }
  } : undefined, modelRouter.service);
  // A person's model access reaches their paired clients (`server.model_access_changed`) and the panel's change
  // stream (`modelAccessChanges`) when it may have changed, with no timer: a committed key or choice change, a
  // key's last-call or check outcome, an IAM decision change, or a change of people. A session's person is told
  // only when IAM lets that session read the snapshot, the person read where the paired program route reads them;
  // all of it goes with `detach`.
  const modelAccessPush = installModelAccessPush({
    // Each recipient is decided as the Secret Keys snapshot decides that session's own call, so the two never disagree (F4).
    registry: api,
    gateway: clientGateway.modelAccessPush,
    sources: [{ subscribe: (listener) => secretKeys.onModelKeysChanged(listener) }, modelAccessLedger, { subscribe: (listener) => api.subscribeDecisionChanges(listener) }],
    identity: options.secretKeyIdentityAuthority ?? (async () => identityAccess),
    stateOf: async ({ sessionId, userId }) => {
      const actorSessionId = `${AUTOMATION_STUDIO_PAIRED_CLIENT_SESSION_PREFIX}${sessionId}`;
      return await modelAccessOf(userId, await secretKeys.snapshotFor({ userId, sessionId: pairedUnlockOf(userId, actorSessionId), ...holderOf(actorSessionId) }));
    }
  });
  registerProductionRunnerApi(api, productionRunner);
  registerRuntimeApi(api, runtime);

  if (paths) {
    registerGlobalDocumentationGenerators({
      docs,
      api,
      backgroundTasks,
      databaseManager,
      deploymentSync,
      rootDir: paths.root
    });
  }

  // Last, once everything the chat's commands reach is bound: work a chat message asks for becomes a run of this
  // service, as the person who sent it (t1114 I-5, I-10).
  automationStudio.conversations.bindFluxNodes(fluxNodes);
  if (options.runtimeBundles) automationStudio.conversations.bindEnvironments(automationStudioConversationEnvironmentsOf(options.runtimeBundles, automationStudio.projects));

  return {
    api,
    automationStudio,
    clientGateway,
    automationStudioClientGateway,
    backgroundTasks,
    databaseManager,
    deploymentSync,
    docs,
    identityAccess,
    productionRunner,
    runtime,
    secretKeys,
    modelAccessChanges: modelAccessPush.changes,
    fluxNodes,
    offlineSettings,
    settings,
    detach: () => {
      stopActivity();
      stopProjectFocus();
      stopConversationPush();
      modelAccessPush.stop();
      // No read or write of the ledger's store starts from here; its promise settles when one already running ends.
      void modelAccessLedger.close();
      // No FluxNode run starts from here; the ones going stop and keep their records, settled below.
      fluxNodesClosed ??= fluxNodes.close?.() ?? Promise.resolve();
      symbolicClosed ??= fluxNodesClosed.finally(() => symbolicHost?.close());
      modelRouterClosed ??= symbolicClosed.finally(() => modelRouter.close());
    },
    settled: async () => {
      await modelAccessLedger.close();
      await (fluxNodesClosed ??= fluxNodes.close?.() ?? Promise.resolve());
      await (symbolicClosed ??= symbolicHost?.close() ?? Promise.resolve());
      await (modelRouterClosed ??= modelRouter.close());
    },
    activity: () => ({
      openProjectDatabases: AutomationStudioGatewayTraceServicePools.of(automationStudio)?.stats().openProjects ?? 0,
      backgroundTasksRunning: backgroundTasks.activity().running,
      backgroundTasksScheduled: backgroundTasks.activity().scheduled,
      openGatewaySessions: clientGateway.snapshot().sessions.filter((session) => session.status !== "disconnected").length,
      taskAttemptsInFlight: automationStudioTaskAttemptsInFlight(automationStudio)
    })
  };
}

/**
 * Re-seals a user's Secret Keys under the new password when that user changes
 * their own password: prepared before Identity Access writes the credential,
 * committed after it, discarded if the change is refused. An administrator's
 * reset of another account carries no current password, so keys sealed under
 * the old one cannot be opened; they are left as they are and stay unreadable
 * with the new password.
 */
function secretKeysCredentialChangeSubscriber(secretKeys: SecretKeysService): IdentityCredentialChangeSubscriber {
  const prepared = new Map<string, string>();
  const take = (identityChangeId: string): string | undefined => {
    const secretChangeId = prepared.get(identityChangeId);
    prepared.delete(identityChangeId);
    return secretChangeId;
  };
  return {
    async prepare(change) {
      if (!change.currentPassword) return;
      const { changeId } = await secretKeys.prepareCredentialChange({
        userId: change.userId,
        currentPassword: change.currentPassword,
        nextPassword: change.newPassword,
        actorSessionId: change.actorSessionId
      });
      prepared.set(change.changeId, changeId);
    },
    async commit(change) {
      const secretChangeId = take(change.changeId);
      if (secretChangeId) await secretKeys.commitCredentialChange(secretChangeId);
      // A reset nobody proved the old password for: what a browser kept opens the old seal, and it must not go on doing so.
      else await secretKeys.credentialUnlocks.lockPerson(change.userId, "password_reset");
    },
    async abort(change) {
      const secretChangeId = take(change.changeId);
      if (secretChangeId) secretKeys.abortCredentialChange(secretChangeId);
    }
  };
}

/**
 * Secret Keys keeps a paired browser's unlock for its credential. The gateway
 * verifies a credential before any of these hears it, and never logs one.
 */
function secretKeysCredentialCustody(secretKeys: SecretKeysService): ClientGatewayCredentialCustody {
  const holder = (client: ClientGatewayCredentialHolder, approvingSessionDigest?: string): SecretKeyCredentialHolder => ({
    holderKind: "paired-client",
    holderId: secretKeyPairedHolderId(client.trustedClientId),
    userId: client.userId,
    expiresAtMs: client.expiresAtMs,
    label: client.name,
    ...(approvingSessionDigest ? { approvingSessionDigest } : {})
  });
  return {
    async issued({ holder: client, credential, approvedBySessionId, approvedBySessionDigest }) {
      if (approvedBySessionId && approvedBySessionDigest && secretKeySessionDigest(approvedBySessionId) !== approvedBySessionDigest) throw new Error("Client approval session evidence does not agree.");
      const digest = approvedBySessionDigest ?? (approvedBySessionId ? secretKeySessionDigest(approvedBySessionId) : undefined);
      const delegateFrom = approvedBySessionId && secretKeys.holdingSession(approvedBySessionId, client.userId)
        ? { sessionId: approvedBySessionId, userId: client.userId } : undefined;
      await secretKeys.credentialUnlocks.presentCredential(holder(client, digest), credential, { verified: true, ...(delegateFrom ? { delegateFrom } : {}) });
    },
    async confirmed({ holder: client, credentialDigest }) {
      await secretKeys.credentialUnlocks.confirmCredential({ holderId: secretKeyPairedHolderId(client.trustedClientId), userId: client.userId, credentialDigest });
    },
    async rotating({ holder: client, previousCredential, nextCredential }) {
      await secretKeys.credentialUnlocks.rotateCredential({ holderId: secretKeyPairedHolderId(client.trustedClientId), userId: client.userId, previousCredential, nextCredential });
    },
    async presented({ holder: client, credential }) {
      await secretKeys.credentialUnlocks.presentCredential(holder(client), credential, { verified: true });
    },
    released: (trustedClientId) => secretKeys.credentialUnlocks.release(secretKeyPairedHolderId(trustedClientId)),
    forgotten: (trustedClientId) => secretKeys.credentialUnlocks.forget(secretKeyPairedHolderId(trustedClientId))
  };
}

function createClientGatewayTrustedClientStore(dataDir: string): ClientGatewayTrustedClientStore {
  const store = new ProgramJsonStore<JsonObject>(programDataFile(dataDir, "client-gateway", "trusted-clients.json"), () => ({ clients: [] }));
  return {
    async load() {
      const data = await store.read();
      return Array.isArray(data.clients) ? data.clients as unknown as ClientGatewayTrustedClient[] : [];
    },
    async save(clients) {
      await store.write({ clients: clients as unknown as JsonObject[] });
    }
  };
}

function positiveNumber(value: string | undefined): number | undefined {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

/**
 * The Flow's own `llmSecretKeyId`, or undefined when it names none. A Flow
 * that cannot be read fails the call: guessing "no key" would spend the
 * caller's own key on a Flow that may name another.
 */
async function flowSecretKeyId(automationStudio: AutomationStudioService, projectId: string, flowId: string): Promise<string | undefined> {
  const flow = await automationStudio.getFlow(projectId, flowId);
  const keyId = flow.metadata?.llmSecretKeyId;
  return typeof keyId === "string" && keyId ? keyId : undefined;
}
