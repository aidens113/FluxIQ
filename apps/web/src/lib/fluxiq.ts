import { gatewayServerRuntime } from "../server/gateway-runtime";
import { getBrowserTrustRepository } from "../server/browser-trust";
import { createWorkspaceTrustAuthority, workspaceKeyPrincipalAuthority, createWorkspaceSessionMetadata } from "../server/connect";
import { FluxIQ, fluxiqLayoutV3Paths, loadServerSettingsFile, removeFluxIQWorkspaceRoot, serverSettingsFileNamed, serverSettingsStartLine, type FluxIQOptions, type ServerSettingsFile } from "fluxiq";
import type { HeldKeys } from "fluxiq/secret-keys";
import type { KeySessionService } from "fluxiq/platform";
import type { IdentityAuthorityOwner } from "fluxiq/auth";
import { existsSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { resolveFluxIQDeploymentSettings, resolveFluxIQProfile, type FluxIQDeploymentSettings } from "fluxiq/platform/profile";
import type { ClientGatewayWebSocketServerHandle } from "../server/client-gateway-websocket";
import { drainGateway, drainState } from "../server/drain";
import { createLogger, type Logger } from "../server/log";
import { evaluateReadiness, type Readiness } from "../server/readiness";
import { attachGatewayAuditPersistence } from "../server/security-audit";
import { announceOwnerClaim } from "../server/startup";
import type { ProvisioningListenerHandle } from "../server/provisioning-listener";
import { createWorkspacePresentations, WorkspacePresentationError, type WorkspacePresentations, type WorkspacePresentationCaller } from "./workspaces/presentation";
import { resolveFluxIQModelProvidersEnabled } from "./model-provider-admission";
import { createTenantFluxIQ, DeferredIamAuditSink, FluxIQWorkspaceManager, initializeFluxIQWebStorage, primaryWorkspaceId, webDataRootHold, WorkspaceDecisionAudit, workspaceIam, workspaceManagerLimits, workspaceTenancyOfProfile } from "./workspaces";

type FluxIQHostModuleRegistration = (fluxiq: FluxIQ) => FluxIQ | void;

type FluxIQWebGlobal = typeof globalThis & {
  // Held on globalThis because Next.js bundles src/instrumentation.ts, which
  // loads the host, separately from the routes that apply it.
  __fluxiqWebHostModule?: { path: string; register: FluxIQHostModuleRegistration; domain?: { rootDir: string; id: string | null }; preparingDomain?: Promise<void> };
  __fluxiqWebPreparation?: Promise<WebRuntimeState> | null;
  /** The settings file FLUXIQ_SETTINGS_FILE named when this server started, read once: a change takes a restart. */
  __fluxiqWebSettingsFile?: ServerSettingsFile;
  __fluxiqWebRuntime?: {
    /**
     * Every workspace's instance (t813). The primary is the instance this
     * runtime serves, carries the shared WebSocket listener, the audit
     * persistence and the provisioning listener, and is the only one under a
     * single-tenancy profile; `getFluxIQ()` returns it.
     */
    workspaces: FluxIQWorkspaceManager;
    /** Builds the primary instance; a reload builds the next one with it. */
    createPrimary: () => FluxIQ;
    /** The IAM decision audit every registry records into, on every profile, until the platform's own sink opens. */
    iamAudit: DeferredIamAuditSink;
    hostModulePath: string | null;
    clientGatewayServer: ClientGatewayWebSocketServerHandle | null;
    /** Set once storage is ready; the readiness probe reads it. */
    initialized?: boolean;
    provisioningListener?: ProvisioningListenerHandle | null;
    provisioningListenerStart?: Promise<void> | null;
    /** The instance whose gateway security events are persisted, and how to stop that. */
    auditedInstance?: FluxIQ | null;
    auditDetach?: (() => void) | null;
    runtimeId: string;
    presentations: WorkspacePresentations;
    initializationPromise?: Promise<void> | null;
    reloadPromise?: Promise<FluxIQ> | null;
    closePromise?: Promise<void> | null;
    shutdownHandlers?: { sigint: () => void; sigterm: () => void } | null;
  };
};

export function getFluxIQ(): FluxIQ {
  const state = getWebRuntimeState();
  startSharedRuntimeServices(state);
  return primaryOf(state);
}

/** Platform composition waits for a primary reload rather than opening its old root during domain-probe cleanup. */
export async function getFluxIQAfterReload(options: { allowDuringShutdown?: boolean } = {}): Promise<FluxIQ> {
  const state = getWebRuntimeState();
  try {
    await state.reloadPromise;
  } catch (error) {
    if (!(options.allowDuringShutdown && error instanceof Error && error.message.startsWith("workspaces.closed:"))) throw error;
  }
  if (state.closePromise && !options.allowDuringShutdown) throw new Error("workspaces.closed: the web server is shutting down");
  // Do not start shared listeners here: the audit may resolve its existing
  // composition while shutdown is draining records before closing the manager.
  return primaryOf(state);
}

/**
 * The process's workspace manager: the primary instance, and under the
 * service profile one instance per tenant workspace. Routes and pages reach a
 * caller's workspace through `workspaceFluxIQ` (`./workspaces`), not this.
 */
export function getFluxIQWorkspaces(): FluxIQWorkspaceManager {
  const state = getWebRuntimeState();
  startSharedRuntimeServices(state);
  return state.workspaces;
}

export async function initializeFluxIQWebRuntime(): Promise<FluxIQ> {
  const settings = resolveFluxIQDeploymentSettings(process.env);
  const globalState = globalThis as FluxIQWebGlobal;
  // Before anything else: a settings file that is missing or wrong starts nothing.
  const settingsFile = webSettingsFile().settingsFile;
  if (settingsFile) createLogger({ format: settings.logFormat }).info(serverSettingsStartLine(settingsFile));
  globalState.__fluxiqWebPreparation ??= (async () => {
    // Before anything opens storage, and inside the preparation a shutdown awaits, so the close
    // that ends this runtime always finds the hold it must give back.
    const root = resolveFluxIQWebHostRoot(process.cwd());
    await webDataRootHold.take(root);
    try {
      if (settings.gateway.enabled) await gatewayServerRuntime.load();
      await loadFluxIQHostModule();
      await prepareFluxIQWebHostDomain();
    } catch (error) {
      // No runtime opened the root yet (the domain probe closes before this throws): give it back with the failure.
      if (!globalState.__fluxiqWebRuntime) await webDataRootHold.release(root);
      throw error;
    }
    return getWebRuntimeState();
  })();
  let state: WebRuntimeState;
  try {
    state = await globalState.__fluxiqWebPreparation;
  } finally {
    globalState.__fluxiqWebPreparation = null;
  }
  await initializeFluxIQWebRuntimeState(state);
  if (state.closePromise) throw new Error("workspaces.closed: the web server is shutting down");
  startSharedRuntimeServices(state);
  const logger = createLogger({ format: settings.logFormat });
  await announceOwnerClaim({
    profile: settings.profile,
    publicOrigin: settings.publicOrigin,
    logger,
    prepare: async () => {
      const { prepareOwnerClaim } = await import("../server/owner-claim");
      return prepareOwnerClaim({ settings, fluxiqDir: primaryOf(state).paths.fluxiq });
    }
  });
  if (settings.profile === "local") {
    const { prepareLocalFirstRun } = await import("../server/owner-claim");
    await prepareLocalFirstRun({ identity: primaryOf(state).programs.identityAccess, origin: settings.publicOrigin, log: (line) => logger.info(line) });
  }
  await startSharedProvisioningListener(state, settings, logger);
  return primaryOf(state);
}

/** Whether the readiness probe may answer 200; reads the runtime without creating one. */
export function getFluxIQWebReadiness(): Readiness {
  const state = (globalThis as FluxIQWebGlobal).__fluxiqWebRuntime;
  const settings = resolveFluxIQDeploymentSettings(process.env);
  return evaluateReadiness({
    initialized: state?.initialized === true,
    draining: drainState.isDraining(),
    gatewayEnabled: settings.gateway.enabled,
    gatewayListening: state?.clientGatewayServer?.status.listening === true
  });
}

export function getFluxIQWebRuntimeStatus(operatorUserId?: string) {
  const state = getWebRuntimeState();
  const instance = primaryOf(state);
  if (state.workspaces.tenancy !== "single") throw new WorkspacePresentationError("caller_required");
  const owner = state.presentations.forInstance(state.workspaces.primaryWorkspaceId, instance);
  if (!owner) throw new WorkspacePresentationError("stale_runtime");
  return operatorUserId ? owner.forCaller({ userId: operatorUserId }).present(presentationHostFacts(state)) : owner.operatorStatus(presentationHostFacts(state));
}

/** Requires a route's held, authorized workspace and caller; never selects a default workspace. */
export function getWorkspaceWebPresentation(workspaceId: string, instance: FluxIQ, caller: WorkspacePresentationCaller) {
  const state = getWebRuntimeState();
  const owner = state.presentations.forInstance(workspaceId, instance);
  if (!owner) throw new WorkspacePresentationError("stale_runtime");
  const selected = owner.forCaller(caller);
  return Object.freeze({
    context: selected.context,
    beginContextWrite: selected.beginContextWrite,
    present: () => selected.present(presentationHostFacts(state))
  });
}

function presentationHostFacts(state: WebRuntimeState) {
  const settings = resolveFluxIQDeploymentSettings(process.env);
  return {
    hostModulePath: state.hostModulePath,
    clientGatewayPublicUrl: settings.gateway.publicUrl,
    clientGatewayStarted: Boolean(state.clientGatewayServer),
    clientGatewayListening: state.clientGatewayServer?.status.listening ?? false,
    clientGatewayError: state.clientGatewayServer?.status.error ?? null
  };
}

/** Read guards must fail immediately during primary replacement, never wait while holding a lease. */
export function isCurrentFluxIQPrimary(instance: FluxIQ): boolean {
  const state = (globalThis as FluxIQWebGlobal).__fluxiqWebRuntime;
  return Boolean(state && !state.reloadPromise && !state.closePromise && state.workspaces.get(state.workspaces.primaryWorkspaceId)?.fluxiq === instance);
}

/** Replaces the primary instance with a new one built from the current host module; tenant workspaces are left as they are. */
export async function reloadFluxIQWebInstance(): Promise<FluxIQ> {
  const state = getWebRuntimeState();
  if (state.closePromise) throw new Error("workspaces.closed: the web server is shutting down");
  state.reloadPromise ??= reloadPrimary(state).finally(() => { state.reloadPromise = null; });
  return await state.reloadPromise;
}

async function reloadPrimary(state: WebRuntimeState): Promise<FluxIQ> {
  resolveFluxIQModelProvidersEnabled();
  if (resolveFluxIQWebHostRoot(process.cwd()) !== primaryOf(state).paths.root) {
    throw new Error("workspaces.root_changed: restart the web runtime to change its host root; reload keeps every workspace on its existing root");
  }
  // Before anything closes, so a host that fails to load leaves the old runtime serving.
  await loadFluxIQHostModule();
  if (state.closePromise) throw new Error("workspaces.closed: the web server is shutting down");
  const gateway = state.clientGatewayServer;
  state.clientGatewayServer = null;
  state.presentations.invalidate(state.workspaces.primaryWorkspaceId, primaryOf(state));
  try {
    if (gateway) await gateway.close();
  } finally {
    await primaryOf(state).close();
  }
  await prepareFluxIQWebHostDomain(true);
  if (state.closePromise) throw new Error("workspaces.closed: the web server is shutting down");
  state.workspaces.replacePrimary(state.createPrimary());
  state.initializationPromise = null;
  await initializeFluxIQWebRuntimeState(state);
  if (state.closePromise) throw new Error("workspaces.closed: the web server is shutting down");
  startSharedRuntimeServices(state);
  return primaryOf(state);
}

async function initializeFluxIQWebRuntimeState(state: WebRuntimeState): Promise<void> {
  state.initializationPromise ??= initializeFluxIQWebStorage(primaryOf(state));
  await state.initializationPromise;
  state.initialized = !state.closePromise;
}

export async function closeFluxIQWebRuntime(): Promise<void> {
  const globalState = globalThis as FluxIQWebGlobal;
  // Startup may still be closing its host-domain probe before the runtime
  // record exists. Await it so shutdown cannot miss a later-created primary.
  if (!globalState.__fluxiqWebRuntime && globalState.__fluxiqWebPreparation) {
    // Only waits for preparation; its caller owns any startup failure.
    await globalState.__fluxiqWebPreparation.then(() => undefined, () => undefined);
  }
  const state = globalState.__fluxiqWebRuntime;
  if (!state) return;
  state.closePromise ??= (async () => {
    state.initialized = false;
    state.presentations.close();
    const errors: unknown[] = [];
    try {
      await state.reloadPromise;
    } catch (error) {
      // A reload cancelled by this shutdown leaves its primary for the manager to close.
      if (!(error instanceof Error && error.message.startsWith("workspaces.closed:"))) errors.push(error);
    }
    const primary = primaryOf(state);
    await flushIamAudit(state);
    // The private listener first: nothing may provision while the rest shuts down.
    const provisioningStart = state.provisioningListenerStart ?? null;
    state.provisioningListenerStart = null;
    try {
      await provisioningStart;
    } catch {
      /* best-effort: a listener that failed to start has nothing to close */
    }
    const provisioningListener = state.provisioningListener ?? null;
    state.provisioningListener = null;
    try {
      if (provisioningListener) await provisioningListener.close();
    } catch (error) {
      errors.push(error);
    }
    state.auditDetach?.();
    state.auditDetach = null;
    state.auditedInstance = null;
    const gateway = state.clientGatewayServer;
    state.clientGatewayServer = null;
    try { if (gateway) await gateway.close(); } catch (error) { errors.push(error); }
    // The startup caller observes initialization rejection. Wait for its IO
    // before cleanup without treating that same rejection as a close failure.
    await state.initializationPromise?.then(() => undefined, () => undefined);
    // Every workspace, tenants first and the primary last; admitted work drains
    // before the last IAM audit flush and the root-owned audit store close.
    let storageClosed = true;
    try {
      await state.workspaces.close();
    } catch (error) {
      storageClosed = false;
      errors.push(error);
    }
    await flushIamAudit(state);
    try {
      const { closePlatformServices } = await import("../server/provisioning-listener");
      await closePlatformServices(primary);
    } catch (error) {
      storageClosed = false;
      errors.push(error);
    } finally {
      removeFluxIQWebShutdownHooks(state);
    }
    // The data root goes back with this close, once every instance and root-owned store is
    // closed, so the next server on it never opens what this one still writes. A close that
    // failed keeps it until the process exits, which gives it up (`fluxiq/server`).
    if (storageClosed) {
      try { await webDataRootHold.release(primary.paths.root); } catch (error) { errors.push(error); }
    }
    if (errors.length === 1) throw errors[0];
    if (errors.length > 1) throw new AggregateError(errors, "web_runtime.close_failed");
  })();
  await state.closePromise;
}

function getWebRuntimeState(): WebRuntimeState {
  const globalState = globalThis as FluxIQWebGlobal;
  globalState.__fluxiqWebRuntime ??= createWebRuntimeState();
  primaryOf(globalState.__fluxiqWebRuntime);
  registerFluxIQWebShutdownHooks(globalState.__fluxiqWebRuntime);
  return globalState.__fluxiqWebRuntime;
}

/**
 * The runtime record and its workspace manager. The deployment profile picks
 * the tenancy: `service` is multi-tenant, and every instance (the primary
 * included) then decides by its workspace's IAM policies; `local` and
 * `self-hosted` keep one instance, deciding exactly as before. On every
 * profile each instance records its route decisions (every state change and
 * every refusal, never an allowed read) into the platform's audit, and defers
 * an account holder's role and sign-in to provisioning.
 */
function createWebRuntimeState(): WebRuntimeState {
  const profile = resolveFluxIQProfile(process.env);
  const tenancy = workspaceTenancyOfProfile(profile);
  const presentations = createWorkspacePresentations();
  const runtimeId = `web.${Date.now().toString(36)}.${Math.random().toString(36).slice(2)}`;
  let generation = 0;
  const primaryId = primaryWorkspaceId();
  const platform = () => import("../server/provisioning-listener");
  const iamAudit = new DeferredIamAuditSink(async () => (await platform()).getPlatformIamAuditSink(), {
    onError: (error) => webLogger().warn("[FluxIQ] The IAM audit could not be opened; decisions wait in memory until it opens.", { reason: error.name })
  });
  const decisions = new WorkspaceDecisionAudit(iamAudit);
  const iamOf = (workspaceId: string): Pick<FluxIQOptions, "iam"> => ({
    iam: workspaceIam(tenancy, workspaceId, { platformServices: async () => (await platform()).getPlatformServices(), audit: decisions.sink })
  });
  // Lazy, as the audit is: the platform services are composed on first use.
  const accountAuthority: IdentityAuthorityOwner = { holdsAuthorityOf: async (userId) => (await platform()).platformAuthorityOwner.holdsAuthorityOf(userId) };
  // Before an instance serves anything: its reads are known to the audit, and
  // its Identity Access refuses to change an account holder's role or sign-in.
  const opened = (workspaceId: string, fluxiq: FluxIQ): FluxIQ => {
    decisions.learn(fluxiq.programs.api);
    fluxiq.programs.identityAccess.authority.holdElsewhere(accountAuthority);
    // An empty store gets no account anyone knows the password of, on every profile: the owner is
    // created by the claim, through the printed setup link on `local` and the one-time setup code on
    // `self-hosted` and `service`. A store made before this still holding admin/admin keeps it until
    // the claim retires it (`server/owner-claim/retire-default-admin.ts`).
    fluxiq.programs.identityAccess.firstRun.startUnclaimed();
    const owner = presentations.bind({ workspaceId, instance: fluxiq, profile, runtimeId: `${runtimeId}.${++generation}`, isCurrent: () => !state.closePromise && workspaces.get(workspaceId)?.fluxiq === fluxiq });
    fluxiq.programs.automationStudioClientGateway.setClientRecordingContextProvider(owner.recordingContextProvider);
    return fluxiq;
  };
  const createPrimary = () => opened(primaryId, createFluxIQWebInstance({
    ...iamOf(primaryId),
    secretKeySessions: webKeySessions,
    ...(tenancy === "multi" ? { clientGatewayTrustedClientStore: (paths: FluxIQ["paths"]) => getBrowserTrustRepository(paths.fluxiq).scopedStore(primaryId) } : {})
  }));
  // The platform's identity directory, where every tenant's people sign in.
  const platformIdentity = async () => (await getFluxIQAfterReload()).programs.identityAccess;
  const tenantOptions = ({ workspaceId, heldKeys, primary }: { workspaceId: string; heldKeys: HeldKeys; primary: FluxIQ }) => ({
    workspaceId, heldKeys, dataRoot: primary.paths.root, ...iamOf(workspaceId),
    clientGatewayTrustedClientStore: getBrowserTrustRepository(primary.paths.fluxiq).scopedStore(workspaceId),
    clientGatewayTrustAuthority: createWorkspaceTrustAuthority(workspaceId),
    clientGatewaySessionMetadata: createWorkspaceSessionMetadata(workspaceId),
    secretKeyPrincipalAuthority: workspaceKeyPrincipalAuthority(workspaceId),
    secretKeyIdentityAuthority: platformIdentity,
    secretKeySessions: webKeySessions,
    identityDirectory: platformIdentity,
    instantiate: createTenantFluxIQInstance
  });
  const workspaces = new FluxIQWorkspaceManager({
    tenancy,
    primaryWorkspaceId: primaryId,
    createPrimary,
    onRetire: ({ workspaceId, fluxiq }) => { presentations.invalidate(workspaceId, fluxiq); },
    ...(tenancy === "multi" ? {
      createTenant: async input => opened(input.workspaceId, await createTenantFluxIQ(tenantOptions(input))),
      openExistingTenant: async input => {
        const instance = await createTenantFluxIQ({ ...tenantOptions(input), existingOnly: true, beforeOpen: input.beforeOpen });
        return instance ? opened(input.workspaceId, instance) : null;
      },
      removeTenantRoot: async ({ workspaceId, primary }) => {
        await removeFluxIQWorkspaceRoot(fluxiqLayoutV3Paths(primary.paths.root), workspaceId);
      }
    } : {}),
    ...workspaceManagerLimits(process.env),
    warn: (message, fields) => webLogger().warn(message, fields)
  });
  const state: WebRuntimeState = {
    workspaces,
    createPrimary,
    iamAudit,
    hostModulePath: resolveFluxIQHostModulePath(),
    clientGatewayServer: null,
    runtimeId,
    presentations
  };
  return state;
}

export function createFluxIQWebInstance(options: Pick<FluxIQOptions, "iam" | "clientGatewayTrustedClientStore" | "secretKeySessions"> = {}): FluxIQ {
  const modelProvidersEnabled = resolveFluxIQModelProvidersEnabled();
  const rootDir = resolveFluxIQWebHostRoot(process.cwd());
  const extra = {
    ...(options.iam ? { iam: options.iam } : {}),
    ...(options.secretKeySessions ? { secretKeySessions: options.secretKeySessions } : {}),
    ...(options.clientGatewayTrustedClientStore ? { clientGatewayTrustedClientStore: options.clientGatewayTrustedClientStore } : {})
  };
  const host = (globalThis as FluxIQWebGlobal).__fluxiqWebHostModule;
  const hostPath = resolveFluxIQHostModulePath();
  if (hostPath && !explicitFluxIQDomainId() && (host?.path !== hostPath || host.domain?.rootDir !== rootDir)) {
    throw new Error("The host's domain has not been prepared; await initializeFluxIQWebRuntime() before creating its primary instance.");
  }
  const domainId = hostPath && !explicitFluxIQDomainId() ? host?.domain?.id : null;
  return applyFluxIQHostModule(FluxIQ.create({ rootDir, ...(domainId ? { domainId } : {}), modelProvidersEnabled, ...webSettingsFile(), ...extra }));
}

/**
 * The settings file every instance of this server is given (FLUXIQ_SETTINGS_FILE), or none. Read
 * once per process, so the primary, a reloaded primary and every tenant workspace hold the same values.
 */
function webSettingsFile(): Pick<FluxIQOptions, "settingsFile"> {
  const globalState = globalThis as FluxIQWebGlobal;
  const named = serverSettingsFileNamed({ env: process.env });
  if (!named) return {};
  if (globalState.__fluxiqWebSettingsFile?.path !== named.path) globalState.__fluxiqWebSettingsFile = loadServerSettingsFile(named);
  return { settingsFile: globalState.__fluxiqWebSettingsFile };
}

/**
 * The server's key sessions, which prove again, at each release of a person's model key, the API key's session a
 * FluxNode run was started with (`select-api-key.ts` names the run's payer by it). Loaded on first use, as the key
 * session service itself reads this module.
 */
async function webKeySessions(): Promise<Pick<KeySessionService, "validateSession">> {
  return (await import("../server/key-sessions")).getKeySessionService();
}

/** Resolve and fully close the host's probe before a synchronous primary can open storage on the same root. */
async function prepareFluxIQWebHostDomain(refresh = false): Promise<void> {
  const host = (globalThis as FluxIQWebGlobal).__fluxiqWebHostModule;
  if (!resolveFluxIQHostModulePath() || explicitFluxIQDomainId() || !host) return;
  const rootDir = resolveFluxIQWebHostRoot(process.cwd());
  if (host.preparingDomain) await host.preparingDomain;
  if (!refresh && host.domain?.rootDir === rootDir) return;
  const preparing = (async () => {
    const probe = await withHostModule(FluxIQ.create({ rootDir, modelProvidersEnabled: resolveFluxIQModelProvidersEnabled() }));
    let id: string | null;
    try {
      id = soleHostDomainId(probe);
    } finally {
      await probe.close({ mode: "evict" });
    }
    host.domain = { rootDir, id };
  })();
  host.preparingDomain = preparing;
  try {
    await preparing;
  } finally {
    if (host.preparingDomain === preparing) delete host.preparingDomain;
  }
}

/**
 * A tenant workspace's instance, built as the primary is (the host module
 * applied, the one host domain picked when no domain is named), on the options
 * the manager gives. The instance built to read the host's domains is closed
 * before the one that keeps the domain is built on the same root.
 */
async function createTenantFluxIQInstance(options: FluxIQOptions): Promise<FluxIQ> {
  const modelProvidersEnabled = resolveFluxIQModelProvidersEnabled();
  const first = await withHostModule(FluxIQ.create({ ...options, ...webSettingsFile(), modelProvidersEnabled }));
  const domainId = soleHostDomainId(first);
  if (!domainId) return first;
  await first.close({ mode: "evict" });
  return await withHostModule(FluxIQ.create({ ...options, domainId, ...webSettingsFile(), modelProvidersEnabled }));
}

/** Applies the host module; an instance the host refused is closed rather than left attached to the process. */
async function withHostModule(fluxiq: FluxIQ): Promise<FluxIQ> {
  try {
    return applyFluxIQHostModule(fluxiq);
  } catch (error) {
    await fluxiq.close({ mode: "evict" });
    throw error;
  }
}

/** The host's one registered domain, when the instance has none active and none is named in the environment. */
function soleHostDomainId(fluxiq: FluxIQ): string | null {
  if (fluxiq.activeDomainId) return null;
  if (explicitFluxIQDomainId()) return null;
  const domains = fluxiq.domains.summaries();
  return domains.length === 1 ? domains[0]!.id : null;
}

function primaryOf(state: WebRuntimeState): FluxIQ {
  return state.workspaces.primary().fluxiq;
}

/** Writes the IAM decisions still held; a failure is reported, never allowed to stop the shutdown. */
async function flushIamAudit(state: WebRuntimeState): Promise<void> {
  try {
    await state.iamAudit.flush();
  } catch (error) {
    webLogger().warn("[FluxIQ] The IAM audit could not be written before shutdown.", { reason: error instanceof Error ? error.name : "unknown" });
  }
}

/** A logger for the runtime's own lines; a bad log setting falls back to text rather than failing the line. */
function webLogger(): Logger {
  try {
    return createLogger({ format: resolveFluxIQDeploymentSettings(process.env).logFormat });
  } catch (error) {
    const fallback = createLogger({ format: "text" });
    fallback.warn("[FluxIQ] The deployment settings could not be read for the log format.", { reason: error instanceof Error ? error.name : "unknown" });
    return fallback;
  }
}

/**
 * Loads FLUXIQ_HOST_MODULE with a native dynamic import(). FluxIQ packages are
 * ESM-only and export only the `import` condition, so a host reaches public
 * subpaths such as `fluxiq/automation` only as an ES module; require()
 * cannot resolve them. import() also still loads a CommonJS host that needs no
 * FluxIQ runtime import. Registration stays synchronous, so the web server
 * awaits this once at startup (src/instrumentation.ts) before creating the runtime.
 */
export async function loadFluxIQHostModule(): Promise<string | null> {
  const resolved = resolveFluxIQHostModulePath();
  if (!resolved) return null;
  const globalState = globalThis as FluxIQWebGlobal;
  if (globalState.__fluxiqWebHostModule?.path === resolved) return resolved;
  const register = fluxIQHostModuleRegistration(await importFluxIQHostModule(resolved));
  if (!register) {
    throw new Error(`FLUXIQ_HOST_MODULE must export registerFluxIQHost() or a default registration function: ${resolved}`);
  }
  globalState.__fluxiqWebHostModule = { path: resolved, register };
  return resolved;
}

export function applyFluxIQHostModule(fluxiq: FluxIQ): FluxIQ {
  const resolved = resolveFluxIQHostModulePath();
  if (!resolved) return fluxiq;
  const loaded = (globalThis as FluxIQWebGlobal).__fluxiqWebHostModule;
  if (!loaded || loaded.path !== resolved) {
    throw new Error(`FLUXIQ_HOST_MODULE has not been loaded; await loadFluxIQHostModule() before creating the web runtime: ${resolved}`);
  }
  const registered = loaded.register(fluxiq);
  const maybePromise = registered as unknown as { then?: unknown };
  if (registered && typeof maybePromise.then === "function") {
    throw new Error(`FLUXIQ_HOST_MODULE registration must be synchronous for the web runtime: ${resolved}`);
  }
  return registered ?? fluxiq;
}

export function resolveFluxIQHostModulePath(): string | null {
  const hostModulePath = process.env.FLUXIQ_HOST_MODULE;
  if (!hostModulePath?.trim()) return null;
  const resolved = path.resolve(hostModulePath.trim());
  if (!existsSync(resolved)) {
    throw new Error(`FLUXIQ_HOST_MODULE points to a missing file: ${resolved}`);
  }
  return resolved;
}

async function importFluxIQHostModule(modulePath: string): Promise<Record<string, unknown>> {
  try {
    // The host path is known only at runtime, so Next.js must leave this a
    // native import() rather than bundle it; @vite-ignore quiets Vite in tests.
    return await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ /* @vite-ignore */ pathToFileURL(modulePath).href) as Record<string, unknown>;
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code === "ERR_PACKAGE_PATH_NOT_EXPORTED") {
      throw new Error(`FLUXIQ_HOST_MODULE could not resolve a package export. FluxIQ packages are ESM-only, so a host that imports them must be an ES module (.mjs, or .js under "type": "module"): ${modulePath}`, { cause: error });
    }
    throw error;
  }
}

function fluxIQHostModuleRegistration(namespace: Record<string, unknown>): FluxIQHostModuleRegistration | null {
  // import() of a CommonJS host exposes module.exports as the default export.
  const commonJsExports = typeof namespace.default === "object" && namespace.default !== null
    ? namespace.default as Record<string, unknown>
    : {};
  const register = [namespace.registerFluxIQHost, commonJsExports.registerFluxIQHost, namespace.default, commonJsExports.default]
    .find((candidate) => typeof candidate === "function");
  return (register as FluxIQHostModuleRegistration | undefined) ?? null;
}

function explicitFluxIQDomainId(): string | null {
  return (process.env.FLUXIQ_DOMAIN_ID || process.env.FLUXIQ_HOST_DOMAIN || "").trim() || null;
}

type WebRuntimeState = NonNullable<FluxIQWebGlobal["__fluxiqWebRuntime"]>;

function startSharedRuntimeServices(state: WebRuntimeState): void {
  const settings = resolveFluxIQDeploymentSettings(process.env);
  const logger = createLogger({ format: settings.logFormat });
  startSharedClientGateway(state, settings, logger);
  persistGatewaySecurityEvents(state, settings, logger);
}

function startSharedClientGateway(state: WebRuntimeState, settings: FluxIQDeploymentSettings, logger: Logger): void {
  if (state.clientGatewayServer || !settings.gateway.enabled) return;
  const { gateway } = settings;
  process.env.FLUXIQ_PUBLIC_CLIENT_WS_URL ??= gateway.publicUrl; // programs/_shared/runtime.ts still reads it.
  const { startClientGatewayWebSocketServer } = gatewayServerRuntime.read();
  const instance = primaryOf(state);
  instance.programs.clientGateway.bindTransportBuildIdentity(); // Legacy replacement clears active provenance, never its anchor.
  state.clientGatewayServer = startClientGatewayWebSocketServer({
    gateway: instance.programs.clientGateway,
    host: gateway.host,
    port: gateway.port,
    path: gateway.path,
    publicUrl: gateway.publicUrl,
    profile: settings.profile,
    trustProxy: settings.trustProxy,
    limits: gateway.limits,
    ...(settings.profile === "service" ? {
      resolveGateway: async (input) => (await import("../server/browser-trust")).resolveServiceClientGatewayRoute(input)
    } : {}),
    ...(gateway.allowedOrigins ? { allowedOrigins: gateway.allowedOrigins } : {})
  });
  logger.info(`[FluxIQ] Client gateway WebSocket bound to shared runtime ${state.runtimeId} at ${state.clientGatewayServer.publicUrl}`);
}

/** Outside the local profile, gateway security events outlive the in-memory audit ring. */
function persistGatewaySecurityEvents(state: WebRuntimeState, settings: FluxIQDeploymentSettings, logger: Logger): void {
  const instance = primaryOf(state);
  if (settings.profile === "local" || state.auditedInstance === instance) return;
  const gateway = instance.programs.clientGateway;
  state.auditDetach?.();
  state.auditedInstance = instance;
  state.auditDetach = attachGatewayAuditPersistence(gateway, {
    fluxiqDir: instance.paths.fluxiq,
    onWriteError: (reason) => logger.warn("[FluxIQ] The gateway security audit could not be written.", { reason })
  });
}

/** The private listener runs on the service profile only; the barrel is imported late because it imports this module. */
async function startSharedProvisioningListener(state: WebRuntimeState, settings: FluxIQDeploymentSettings, logger: Logger): Promise<void> {
  if (settings.profile !== "service") return;
  state.provisioningListenerStart ??= (async () => {
    const { getPlatformServices, startProvisioningListenerForProfile } = await import("../server/provisioning-listener");
    state.provisioningListener = await startProvisioningListenerForProfile(settings, process.env, getPlatformServices, (line) => logger.info(line));
    if (state.provisioningListener) logger.info(`[FluxIQ] Provisioning listener on ${state.provisioningListener.address.host}:${state.provisioningListener.address.port}`);
  })().catch((error: unknown) => {
    state.provisioningListenerStart = null;
    throw error;
  });
  await state.provisioningListenerStart;
}

function registerFluxIQWebShutdownHooks(state: NonNullable<FluxIQWebGlobal["__fluxiqWebRuntime"]>): void {
  if (state.shutdownHandlers) return;
  const shutdown = (exitCode: number) => {
    void closeFluxIQWebRuntime().finally(() => process.exit(exitCode));
  };
  const sigint = () => shutdown(130);
  const sigterm = () => {
    const drainSeconds = resolveDrainSeconds();
    if (drainSeconds <= 0) return shutdown(143);
    const logger = createLogger({ format: resolveFluxIQDeploymentSettings(process.env).logFormat });
    logger.info(`[FluxIQ] Draining for up to ${drainSeconds} s before shutdown`);
    void drainGateway({ gateway: state.clientGatewayServer, drainSeconds })
      .then((drained) => logger.info(drained ? "[FluxIQ] Drain finished: no connections left" : "[FluxIQ] Drain time is up: closing with connections open"))
      .catch((error: unknown) => logger.warn("[FluxIQ] The drain failed; closing now", { reason: error instanceof Error ? error.name : "unknown" }))
      .finally(() => shutdown(143));
  };
  state.shutdownHandlers = { sigint, sigterm };
  process.once("SIGINT", sigint);
  process.once("SIGTERM", sigterm);
}

function removeFluxIQWebShutdownHooks(state: NonNullable<FluxIQWebGlobal["__fluxiqWebRuntime"]>): void {
  const handlers = state.shutdownHandlers;
  if (!handlers) return;
  process.off("SIGINT", handlers.sigint);
  process.off("SIGTERM", handlers.sigterm);
  state.shutdownHandlers = null;
}
function findWorkspaceRoot(startDir: string): string {
  let current = path.resolve(startDir);
  while (true) {
    if (existsSync(path.join(current, "pnpm-workspace.yaml")) && existsSync(path.join(current, "packages", "fluxiq"))) {
      return current;
    }
    const parent = path.dirname(current);
    if (parent === current) return path.resolve(startDir);
    current = parent;
  }
}

export function resolveFluxIQWebHostRoot(startDir: string): string {
  const explicitRoot = process.env.FLUXIQ_IMPORTER_ROOT || process.env.FLUXIQ_HOST_ROOT || process.env.FLUXIQ_ROOT;
  if (explicitRoot?.trim()) return path.resolve(explicitRoot.trim());
  const root = findWorkspaceRoot(startDir);
  if (isFluxIQSourceCheckout(root) && process.env.FLUXIQ_ALLOW_FRAMEWORK_REPO_ROOT !== "true") {
    throw new Error([
      "FluxIQ web panel needs an importing repository root for runtime state.",
      `Refusing to use the FluxIQ framework source checkout as the host root: ${root}`,
      "Set FLUXIQ_IMPORTER_ROOT, FLUXIQ_HOST_ROOT, or FLUXIQ_ROOT to the repo that owns .fluxiq data.",
      "For one-off framework development only, set FLUXIQ_ALLOW_FRAMEWORK_REPO_ROOT=true."
    ].join(" "));
  }
  return root;
}

function isFluxIQSourceCheckout(root: string): boolean {
  return existsSync(path.join(root, "pnpm-workspace.yaml"))
    && existsSync(path.join(root, "packages", "fluxiq", "src", "framework", "index.ts"))
    && existsSync(path.join(root, "apps", "web", "package.json"));
}

/** A bad deployment setting must not block a shutdown, so it falls back to closing at once. */
function resolveDrainSeconds(): number {
  try {
    return resolveFluxIQDeploymentSettings(process.env).drainSeconds;
  } catch {
    return 0;
  }
}
