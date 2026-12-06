import { readFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ComponentRegistry } from "../components/index.ts";
import type { ClientGatewayTrustedClientStore, ClientGatewayTrustAuthority, ClientGatewaySessionMetadataProvider } from "../client-gateway/index.ts";
import { DomainRegistry, domainSummary, normalizeDomainId, type DomainRegistration } from "../domains/index.ts";
import {
  IoRegistry,
  type DomainIoRegistration,
  type IoRegistration,
  type IoSnapshot,
  type IoValidationIssue,
  validateDomainIo,
  validateIoRequirements
} from "../io/index.ts";
import { buildProgramDirectory, createGlobalProgramRuntime, registerHostDocumentationGenerators, type HeldKeys, type GlobalProgramRuntime, type GlobalProgramRuntimeOptions, type ProgramDirectory, type ProgramApiIamOptions } from "../programs/index.ts";
import { programStateConnections } from "./persistence/program-state/state-connections.ts";
import { activeServerSettings, serverSetting, type ServerSettingsFile, type ServerSettingsLayer } from "../platform/server-settings/index.ts";
import { AutomationStudioRuntimeBundles } from "../runtime/automation-runtimes/index.ts";
import { AutomationStudioIoRecorder, type AutomationStudioNativeNodeRuntime, type AutomationStudioReusableLlmContextHostConfiguration } from "./automation-service/public/index.ts";
import { initializeFluxIQStorage, inspectFluxIQStorage, type FluxIQStorageInspection } from "./storage-layout.ts";
import { migrateFluxIQStorage, rollbackFluxIQStorageMigration, type FluxIQStorageMigrationResult } from "./storage-migration.ts";

export * from "./storage-layout.ts";
export * from "./layout-v3/index.ts";
export * from "./storage-migration.ts";
export * from "./uncommitted-v2-adoption.ts";
export {
  SettingsBinding,
  SettingsPanelStore,
  resolveSettingsForRun,
  type SettingsBound,
  type SettingsChange
} from "./settings/index.ts";
export {
  activeServerSettings,
  bindServerSettings,
  boundServerSettings,
  isServerSettingsLayer,
  loadNamedServerSettings,
  loadServerSettingsFile,
  parseServerSettingsFile,
  resolveServerSettings,
  serverSetting,
  ServerSettingsFileError,
  serverSettingsFileNamed,
  serverSettingsStartLine,
  type ServerSettingsFile,
  type ServerSettingsFileNamed,
  type ServerSettingsLayer
} from "../platform/server-settings/index.ts";

export type FluxIQHostPaths = {
  root: string;
  fluxiq: string;
  domainId?: string | null;
  domainRoot?: string | null;
  config: string;
  data: string;
  databases: string;
  inputs: string;
  outputs: string;
  streams: string;
  domains: string;
  domainPrograms: string;
  domainInputs: string;
  domainOutputs: string;
  domainConfigs: string;
  domainData: string;
  domainDatabases: string;
  recordings: string;
  policies: string;
  logs: string;
  temp: string;
  artifacts?: string;
  cache?: string;
};

export type FluxIQSetupOptions = {
  createGitkeep?: boolean;
  createConfig?: boolean;
  createGuides?: boolean;
};

export type FluxIQOptions = {
  rootDir?: string;
  fluxiqDir?: string;
  domainId?: string | null;
  dataDir?: string;
  databasesDir?: string;
  inputsDir?: string;
  outputsDir?: string;
  streamsDir?: string;
  domainsDir?: string;
  domainProgramsDir?: string;
  domainInputsDir?: string;
  domainOutputsDir?: string;
  domainConfigsDir?: string;
  domainDataDir?: string;
  domainDatabasesDir?: string;
  recordingsDir?: string;
  policiesDir?: string;
  logsDir?: string;
  tempDir?: string;
  domains?: DomainRegistration[];
  io?: IoRegistration[];
  nativeNodeRuntime?: AutomationStudioNativeNodeRuntime;
  loadEnv?: boolean;
  /** Omitted enables the host's built-in model provider bindings. */
  modelProvidersEnabled?: boolean;
  secretKeyHostProtection?: GlobalProgramRuntimeOptions["secretKeyHostProtection"];
  secretKeyProtectionStoreId?: string;
  secretKeyPrincipalAuthority?: GlobalProgramRuntimeOptions["secretKeyPrincipalAuthority"];
  secretKeyIdentityAuthority?: GlobalProgramRuntimeOptions["secretKeyIdentityAuthority"];
  /** The host's key sessions, which prove a person acting through an API key's session at each model-key release. */
  secretKeySessions?: GlobalProgramRuntimeOptions["secretKeySessions"];
  /** The managed-host pool for the runtime's one FluxNode service, made once its gateway exists (`fluxiq dev --hosts`). */
  fluxNodeHosts?: GlobalProgramRuntimeOptions["fluxNodeHosts"];
  /** The self-host settings file, loaded once by the host when it started (`loadNamedServerSettings`): this instance's server layer, and the process's. */
  settingsFile?: ServerSettingsFile;
  envFiles?: string[];
  /**
   * Key custody owned by the host rather than this instance (a workspace
   * manager's entry). Omitted, the instance holds its own and `close()` locks
   * every key, as a single local install always has.
   */
  heldKeys?: HeldKeys;
  /** Authoritative workspace-scoped browser trust, optionally resolved after host paths are known. Absent preserves local JSON. */
  clientGatewayTrustedClientStore?: ClientGatewayTrustedClientStore | ((paths: FluxIQHostPaths) => ClientGatewayTrustedClientStore);
  /** Trusted server authority for pre-socket client consent. Absent, consent issuance fails closed. */
  clientGatewayTrustAuthority?: ClientGatewayTrustAuthority;
  clientGatewaySessionMetadata?: ClientGatewaySessionMetadataProvider;
  /**
   * How the program registry decides. Omitted, the profile comes from
   * `FLUXIQ_PROFILE` (`local` when unset) and decisions are today's. A hosted
   * `service` passes the per-workspace policy `source` and the decision `audit`.
   */
  iam?: ProgramApiIamOptions;
};

/**
 * How `FluxIQ.close()` ends an instance. `shutdown` (the default) is a real
 * stop: every held key is revoked. `evict` drops an idle instance a host will
 * create again: key custody given in `FluxIQOptions.heldKeys` stays held, so its
 * users stay unlocked. Both close the instance's own connections and detach it
 * from process-wide state, and neither touches another instance's.
 */
export type FluxIQCloseOptions = { mode?: "shutdown" | "evict" };

export type FluxIQEnvironment = Partial<Record<FluxIQEnvironmentKey, string | undefined>>;

export type FluxIQEnvironmentKey =
  | "FLUXIQ_DOMAIN_ID"
  | "FLUXIQ_HOST_DOMAIN";

export type FluxIQConfigFile = {
  version: 1 | 2;
  paths: Omit<FluxIQHostPaths, "root">;
  createdBy: "fluxiq";
};

export type FluxIQSetupResult = {
  paths: FluxIQHostPaths;
  created: string[];
  configPath: string;
};

const DEFAULT_FLUXIQ_DIR = ".fluxiq";

export class FluxIQ {
  readonly paths: FluxIQHostPaths;
  readonly domains = new DomainRegistry();
  readonly io = new IoRegistry();
  /** The trusted runtime bundles of this instance, one per domain and FluxNode runtime; empty until an environment registers one. */
  readonly runtimeBundles = new AutomationStudioRuntimeBundles();
  readonly programs: GlobalProgramRuntime;
  readonly runtime: GlobalProgramRuntime["runtime"];
  readonly activeDomainId: string | null;
  readonly storage: FluxIQStorageInspection;
  private closePromise: Promise<void> | null = null;

  constructor(options: FluxIQOptions = {}) {
    const cwd = process.cwd();
    if (options.loadEnv ?? true) {
      loadFluxIQEnv(envLoadOptions(cwd, options.envFiles));
    }
    const env = process.env as FluxIQEnvironment;
    const serverLayer = options.settingsFile?.layer ?? activeServerSettings(process.env);
    const root = path.resolve(options.rootDir ?? storageSetting(serverLayer, "rootDir") ?? process.cwd());
    if ((options.loadEnv ?? true) && root !== cwd) {
      loadFluxIQEnv(envLoadOptions(root, options.envFiles));
    }
    const fluxiqDir = options.fluxiqDir ?? storageSetting(serverLayer, "fluxiqDir") ?? DEFAULT_FLUXIQ_DIR;
    const fluxiq = resolveInside(root, fluxiqDir);
    const activeDomainId = activeHostDomainId(options, env);
    const externalOverrides = configuredStorageOverrides(options, serverLayer);
    this.storage = inspectFluxIQStorage({ fluxiqRoot: fluxiq, activeDomainId, externalOverrides });
    const useV2 = this.storage.layout === "fresh" || this.storage.layout === "v2" || this.storage.layout === "uncommitted_v2";
    const domainRoot = activeDomainId
      ? resolveInside(root, useV2 ? path.join(fluxiqDir, "domains", activeDomainId) : path.join(fluxiqDir, activeDomainId))
      : null;
    const baseDir = useV2 ? fluxiqDir : domainRoot ? path.relative(root, domainRoot) : fluxiqDir;
    const domainSourceRoot = activeDomainId ? path.join("domains", activeDomainId) : "domains";
    this.activeDomainId = activeDomainId;
    this.paths = {
      root,
      fluxiq,
      domainId: activeDomainId,
      domainRoot,
      config: resolveInside(root, useV2 ? path.join(fluxiqDir, "config.json") : path.join(baseDir, "config")),
      data: resolveInside(root, options.dataDir ?? storageSetting(serverLayer, "dataDir") ?? (useV2 ? fluxiqDir : path.join(baseDir, "data"))),
      databases: resolveInside(root, options.databasesDir ?? storageSetting(serverLayer, "databasesDir") ?? (useV2 ? fluxiqDir : path.join(baseDir, "databases"))),
      inputs: resolveInside(root, options.inputsDir ?? storageSetting(serverLayer, "inputsDir") ?? (useV2 && domainRoot ? path.join(path.relative(root, domainRoot), "data", "inputs") : path.join(baseDir, "inputs"))),
      outputs: resolveInside(root, options.outputsDir ?? storageSetting(serverLayer, "outputsDir") ?? (useV2 && domainRoot ? path.join(path.relative(root, domainRoot), "data", "outputs") : path.join(baseDir, "outputs"))),
      streams: resolveInside(root, options.streamsDir ?? storageSetting(serverLayer, "streamsDir") ?? (useV2 ? path.join(fluxiqDir, "cache", "streams") : path.join(baseDir, "streams"))),
      domains: resolveInside(root, options.domainsDir ?? storageSetting(serverLayer, "domainsDir") ?? path.join(fluxiqDir, "domains")),
      domainPrograms: resolveInside(root, options.domainProgramsDir ?? storageSetting(serverLayer, "domainProgramsDir") ?? path.join(domainSourceRoot, "programs")),
      domainInputs: resolveInside(root, options.domainInputsDir ?? storageSetting(serverLayer, "domainInputsDir") ?? path.join(domainSourceRoot, "inputs")),
      domainOutputs: resolveInside(root, options.domainOutputsDir ?? storageSetting(serverLayer, "domainOutputsDir") ?? path.join(domainSourceRoot, "outputs")),
      domainConfigs: resolveInside(root, options.domainConfigsDir ?? storageSetting(serverLayer, "domainConfigsDir") ?? (domainRoot ? path.join(path.relative(root, domainRoot), "config") : path.join(fluxiqDir, "domains"))),
      domainData: resolveInside(root, options.domainDataDir ?? storageSetting(serverLayer, "domainDataDir") ?? (domainRoot ? path.join(path.relative(root, domainRoot), "data") : path.join(fluxiqDir, "domains"))),
      domainDatabases: resolveInside(root, options.domainDatabasesDir ?? storageSetting(serverLayer, "domainDatabasesDir") ?? (domainRoot ?? path.join(fluxiqDir, "domains"))),
      recordings: resolveInside(root, options.recordingsDir ?? storageSetting(serverLayer, "recordingsDir") ?? (useV2 ? path.join(fluxiqDir, "artifacts", "automation-studio") : path.join(baseDir, "recordings"))),
      policies: resolveInside(root, options.policiesDir ?? storageSetting(serverLayer, "policiesDir") ?? (useV2 ? path.join(fluxiqDir, "artifacts", "automation-studio") : path.join(baseDir, "policies"))),
      logs: resolveInside(root, options.logsDir ?? storageSetting(serverLayer, "logsDir") ?? path.join(fluxiqDir, "logs")),
      temp: resolveInside(root, options.tempDir ?? storageSetting(serverLayer, "tempDir") ?? path.join(fluxiqDir, "tmp")),
      artifacts: resolveInside(root, path.join(fluxiqDir, "artifacts")),
      cache: resolveInside(root, path.join(fluxiqDir, "cache"))
    };
    this.programs = createGlobalProgramRuntime(this.paths, {
      ...(options.modelProvidersEnabled !== undefined ? { modelProvidersEnabled: options.modelProvidersEnabled } : {}),
      ...(options.heldKeys ? { heldKeys: options.heldKeys } : {}),
      ...(options.secretKeyHostProtection ? { secretKeyHostProtection: options.secretKeyHostProtection } : {}),
      ...(options.secretKeyProtectionStoreId ? { secretKeyProtectionStoreId: options.secretKeyProtectionStoreId } : {}),
      ...(options.secretKeyPrincipalAuthority ? { secretKeyPrincipalAuthority: options.secretKeyPrincipalAuthority } : {}),
      ...(options.secretKeyIdentityAuthority ? { secretKeyIdentityAuthority: options.secretKeyIdentityAuthority } : {}),
      ...(options.secretKeySessions ? { secretKeySessions: options.secretKeySessions } : {}),
      ...(options.fluxNodeHosts ? { fluxNodeHosts: options.fluxNodeHosts } : {}),
      ...(options.settingsFile ? { serverSettings: options.settingsFile.layer } : {}),
      runtimeBundles: this.runtimeBundles,
      // Always bound, so a FluxNode's environment scope is checked in production. A runtime a registered environment serves is
      // governed by it; the fallback domain (no environment definition registered) is not.
      fluxNodeEnvironments: {
        environmentOf: (runtime) => this.runtimeBundles.forRuntime(runtime)?.environment,
        viewOf: (runtime) => this.runtimeBundles.forRuntime(runtime)?.latestView?.(),
        governs: (runtime) => runtime !== undefined && this.runtimeBundles.forRuntime(runtime) !== this.runtimeBundles.fallback
      },
      ...(options.iam ? { iam: options.iam } : {}),
      ...(options.clientGatewayTrustAuthority ? { clientGatewayTrustAuthority: options.clientGatewayTrustAuthority } : {}),
      ...(options.clientGatewaySessionMetadata ? { clientGatewaySessionMetadata: options.clientGatewaySessionMetadata } : {}),
      ...(options.clientGatewayTrustedClientStore ? {
        clientGatewayTrustedClientStore: typeof options.clientGatewayTrustedClientStore === "function"
          ? options.clientGatewayTrustedClientStore(this.paths) : options.clientGatewayTrustedClientStore
      } : {})
    });
    this.runtime = this.programs.runtime;
    this.programs.automationStudio.bindIoRuntime(this.io, activeDomainId);
    if (options.nativeNodeRuntime) this.programs.automationStudio.bindNativeNodeRuntime(options.nativeNodeRuntime);
    this.programs.automationStudioClientGateway.bindIoRegistry(this.io);

    for (const domain of options.domains ?? []) {
      this.domains.register(domain);
    }
    for (const registration of options.io ?? []) {
      this.io.register(registration);
    }
    registerHostDocumentationGenerators({
      docs: this.programs.docs,
      providers: {
        domains: () => this.domains.all(),
        io: () => this.io.snapshot()
      }
    });
  }

  /** Closes the instance once; a later call returns the first call's result, whatever mode it names. */
  close(options: FluxIQCloseOptions = {}): Promise<void> {
    this.closePromise ??= (async () => {
      const errors: unknown[] = [];
      // First, so a closed instance gets no more activity events and the process-wide hub no longer reaches it (t808).
      try { this.programs.detach(); } catch (error) { errors.push(error); }
      try { await this.programs.backgroundTasks.close(); } catch (error) { errors.push(error); }
      try { await this.programs.clientGateway.close(); } catch (error) { errors.push(error); }
      try {
        await this.programs.automationStudio.close();
      } catch (error) {
        errors.push(error);
      } finally {
        try { this.programs.secretKeys.close({ mode: options.mode ?? "shutdown" }); } catch (error) { errors.push(error); }
      }
      // A store read or write the runtime already started ends before the connections close (t928).
      try { await this.programs.settled(); } catch (error) { errors.push(error); }
      // Program state keeps its database connections open between operations; none outlives FluxIQ (t435), and only this instance's storage root is closed, never another workspace's (t808).
      try { await programStateConnections.close(this.paths.fluxiq); } catch (error) { errors.push(error); }
      if (errors.length === 1) throw errors[0];
      if (errors.length > 1) throw new AggregateError(errors, "fluxiq.close_failed");
    })();
    return this.closePromise;
  }
  static create(options: FluxIQOptions = {}): FluxIQ {
    return new FluxIQ(options);
  }

  registerDomain(registration: DomainRegistration): this {
    this.domains.register(registration);
    return this;
  }

  registerIo(registration: IoRegistration): this {
    this.io.register(registration);
    return this;
  }

  registerDomainIo(registration: DomainIoRegistration): this {
    this.io.register(registration);
    return this;
  }

  bindAutomationStudioNativeNodeRuntime(runtime: AutomationStudioNativeNodeRuntime): this {
    this.programs.automationStudio.bindNativeNodeRuntime(runtime);
    return this;
  }

  /** Host-owned protected reusable-context configuration. The host module owns key custody and rotation. */
  bindAutomationStudioReusableLlmContext(configuration: AutomationStudioReusableLlmContextHostConfiguration): this {
    this.programs.automationStudio.bindReusableLlmContext(configuration);
    return this;
  }

  /** Creates the importer-facing bridge for recording registered IO inputs. */
  createAutomationStudioIoRecorder(options: { domainId?: string; projectId?: string | null } = {}): AutomationStudioIoRecorder {
    const domainId = options.domainId ?? this.activeDomainId;
    if (!domainId) throw new Error("A domainId is required to record domain IO inputs.");
    return new AutomationStudioIoRecorder({
      automationStudio: this.programs.automationStudio,
      io: this.io,
      domainId,
      ...(options.projectId !== undefined ? { projectId: options.projectId } : {})
    });
  }

  ioSnapshot(domainId?: string | null): IoSnapshot {
    return this.io.snapshot(domainId);
  }

  validateDomainIo(domainId: string): IoValidationIssue[] {
    const domain = this.domains.maybeGet(domainId);
    if (!domain) {
      return [{
        severity: "error",
        code: "domain.unknown",
        message: `Unknown domain: ${domainId}`,
        domainId
      }];
    }
    return validateDomainIo(domain.manifest, this.io);
  }

  validateIoRequirements(params: {
    domainId?: string | null;
    requiredInputs?: string[];
    requiredOutputs?: string[];
    source?: string;
  }): IoValidationIssue[] {
    const request: Parameters<typeof validateIoRequirements>[0] = {
      registry: this.io
    };
    if (params.domainId !== undefined) {
      request.domainId = params.domainId;
    }
    if (params.requiredInputs) {
      request.requiredInputs = params.requiredInputs;
    }
    if (params.requiredOutputs) {
      request.requiredOutputs = params.requiredOutputs;
    }
    if (params.source) {
      request.source = params.source;
    }
    return validateIoRequirements(request);
  }

  validateComponentIo(domainId: string | null | undefined, components: ComponentRegistry): IoValidationIssue[] {
    return components.specs().flatMap((spec) => {
      const params: Parameters<FluxIQ["validateIoRequirements"]>[0] = { source: spec.nodeType };
      if (domainId !== undefined) {
        params.domainId = domainId;
      }
      if (spec.requiredInputs) {
        params.requiredInputs = spec.requiredInputs;
      }
      if (spec.requiredOutputs) {
        params.requiredOutputs = spec.requiredOutputs;
      }
      return this.validateIoRequirements(params);
    });
  }

  programDirectory(domainId?: string | null): ProgramDirectory {
    const domain = this.domains.maybeGet(domainId);
    return buildProgramDirectory({
      scope: { domainId: domain?.manifest.id ?? null },
      domains: this.domains.summaries(),
      domain: domain ? domainSummary(domain.manifest) : null,
      domainProgramRoot: this.paths.domainPrograms
    });
  }

  async setup(options: FluxIQSetupOptions = {}): Promise<FluxIQSetupResult> {
    const currentStorage = this.inspectStorage();
    if (currentStorage.layout === "uncommitted_v2") {
      throw new Error("Uncommitted FluxIQ layout v2 requires explicit adoptUncommittedFluxIQStorage() before setup.");
    }
    if (currentStorage.migrationRequired) {
      throw new Error("FluxIQ storage layout v1 requires migrateStorage() before v2 setup.");
    }
    if (this.storage.layout !== "v2" && currentStorage.layout === "v2") {
      throw new Error("FluxIQ storage migration completed. Recreate the FluxIQ instance before setup or runtime writes.");
    }
    if (currentStorage.layout === "fresh" || currentStorage.layout === "v2") {
      const configPath = await initializeFluxIQStorage(this.paths.fluxiq);
      return { paths: this.paths, created: currentStorage.layout === "fresh" ? [this.paths.fluxiq, configPath] : [], configPath };
    }
    const created: string[] = [];
    const directories = [
      this.paths.fluxiq,
      ...(this.paths.domainRoot ? [this.paths.domainRoot] : []),
      this.paths.config,
      this.paths.data,
      this.paths.databases,
      this.paths.inputs,
      this.paths.outputs,
      this.paths.streams,
      this.paths.domains,
      this.paths.domainPrograms,
      this.paths.domainInputs,
      this.paths.domainOutputs,
      this.paths.domainConfigs,
      this.paths.domainData,
      this.paths.domainDatabases,
      this.paths.recordings,
      this.paths.policies,
      this.paths.logs,
      this.paths.temp
    ];

    for (const directory of directories) {
      await mkdir(directory, { recursive: true });
      created.push(directory);
      if (options.createGitkeep ?? true) {
        await ensureTextFile(path.join(directory, ".gitkeep"), "");
      }
      if (options.createGuides ?? true) {
        await ensureTextFile(path.join(directory, "README.md"), guideForDirectory(directory, this.paths));
      }
    }

    const configPath = path.join(this.paths.config, "fluxiq.config.json");
    if (options.createConfig ?? true) {
      await ensureJsonConfig(configPath, {
        version: 1,
        createdBy: "fluxiq",
      paths: {
        fluxiq: this.paths.fluxiq,
        domainId: this.activeDomainId,
        domainRoot: this.paths.domainRoot ?? null,
        config: this.paths.config,
          data: this.paths.data,
          databases: this.paths.databases,
          inputs: this.paths.inputs,
          outputs: this.paths.outputs,
          streams: this.paths.streams,
          domains: this.paths.domains,
          domainPrograms: this.paths.domainPrograms,
          domainInputs: this.paths.domainInputs,
          domainOutputs: this.paths.domainOutputs,
          domainConfigs: this.paths.domainConfigs,
          domainData: this.paths.domainData,
          domainDatabases: this.paths.domainDatabases,
          recordings: this.paths.recordings,
          policies: this.paths.policies,
          logs: this.paths.logs,
          temp: this.paths.temp
        }
      });
    }

    return { paths: this.paths, created, configPath };
  }

  inspectStorage(): FluxIQStorageInspection {
    return inspectFluxIQStorage({ fluxiqRoot: this.paths.fluxiq, activeDomainId: this.activeDomainId, externalOverrides: this.storage.externalOverrides });
  }

  async migrateStorage(): Promise<FluxIQStorageMigrationResult> {
    return await migrateFluxIQStorage({ fluxiqRoot: this.paths.fluxiq, activeDomainId: this.activeDomainId, externalOverrides: this.storage.externalOverrides });
  }

  async rollbackStorageMigration(): Promise<{ rolledBack: boolean; restoredRoots: string[] }> {
    return await rollbackFluxIQStorageMigration(this.paths.fluxiq);
  }
}

export type LoadFluxIQEnvOptions = {
  cwd?: string;
  files?: string[];
  override?: boolean;
};

export function loadFluxIQEnv(options: LoadFluxIQEnvOptions = {}): void {
  const cwd = path.resolve(options.cwd ?? process.cwd());
  const files = options.files ?? [".env", ".env.local"];
  for (const file of files) {
    loadEnvFileIfPresent(path.resolve(cwd, file), options.override ?? false);
  }
}

function resolveInside(root: string, value: string): string {
  return path.isAbsolute(value) ? path.resolve(value) : path.resolve(root, value);
}

function cleanEnv(value: string | undefined): string | undefined {
  const clean = value?.trim();
  return clean ? clean : undefined;
}

function storageSetting(serverLayer: ServerSettingsLayer, name: string): string | undefined {
  return cleanEnv(serverSetting<string>(`server.storage.${name}`, serverLayer));
}

function configuredStorageOverrides(options: FluxIQOptions, serverLayer: ServerSettingsLayer): string[] {
  const values = [
    options.dataDir ?? storageSetting(serverLayer, "dataDir"),
    options.databasesDir ?? storageSetting(serverLayer, "databasesDir"),
    options.recordingsDir ?? storageSetting(serverLayer, "recordingsDir"),
    options.policiesDir ?? storageSetting(serverLayer, "policiesDir"),
    options.logsDir ?? storageSetting(serverLayer, "logsDir"),
    options.tempDir ?? storageSetting(serverLayer, "tempDir")
  ];
  return values.filter((value): value is string => Boolean(value));
}

function activeHostDomainId(options: FluxIQOptions, env: FluxIQEnvironment): string | null {
  const configured = options.domainId ?? cleanEnv(env.FLUXIQ_DOMAIN_ID) ?? cleanEnv(env.FLUXIQ_HOST_DOMAIN) ?? options.domains?.[0]?.manifest.id ?? null;
  if (!configured) return null;
  return normalizeDomainId(configured);
}

function envLoadOptions(cwd: string, files: string[] | undefined): LoadFluxIQEnvOptions {
  return files ? { cwd, files } : { cwd };
}

function readTextFileIfPresent(filePath: string): string {
  try {
    return readFileSync(filePath, "utf8");
  } catch {
    return "";
  }
}

function loadEnvFileIfPresent(filePath: string, override: boolean): void {
  const content = readTextFileIfPresent(filePath);
  for (const [key, value] of parseEnv(content)) {
    if (!override && process.env[key] !== undefined) continue;
    process.env[key] = value;
  }
}

function parseEnv(content: string): Array<[string, string]> {
  const rows: Array<[string, string]> = [];
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const assignment = line.startsWith("export ") ? line.slice(7).trim() : line;
    const equalsIndex = assignment.indexOf("=");
    if (equalsIndex <= 0) continue;
    const key = assignment.slice(0, equalsIndex).trim();
    const value = unquoteEnvValue(assignment.slice(equalsIndex + 1).trim());
    if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
      rows.push([key, value]);
    }
  }
  return rows;
}

function unquoteEnvValue(value: string): string {
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
    return value.slice(1, -1);
  }
  const commentIndex = value.indexOf(" #");
  return commentIndex >= 0 ? value.slice(0, commentIndex).trim() : value;
}

async function ensureJsonConfig(filePath: string, config: FluxIQConfigFile): Promise<void> {
  try {
    await readFile(filePath, "utf8");
    return;
  } catch {
    await writeFile(filePath, `${JSON.stringify(config, null, 2)}\n`, "utf8");
  }
}

async function ensureTextFile(filePath: string, content: string): Promise<void> {
  try {
    await readFile(filePath, "utf8");
    return;
  } catch {
    await writeFile(filePath, content, "utf8");
  }
}

function guideForDirectory(directory: string, paths: FluxIQHostPaths): string {
  const normalized = path.resolve(directory);
  const guideEntries: Array<[string, string]> = [
    [paths.fluxiq, "FluxIQ runtime state, generated artifacts, and host-local framework files live under this root.\n"],
    ...(paths.domainRoot ? [[paths.domainRoot, `FluxIQ runtime state for the ${paths.domainId} host domain lives under this root.\n`] as [string, string]] : []),
    [paths.config, "Host-project FluxIQ configuration files live here.\n"],
    [paths.data, "Framework-managed JSON data and repository state live here.\n"],
    [paths.databases, "Framework-managed database files and migration state live here.\n"],
    [paths.inputs, "Runtime input cache/snapshots received by FluxIQ live here.\n"],
    [paths.outputs, "Runtime output dispatch logs and output artifacts live here.\n"],
    [paths.streams, "Stream checkpoints, cursors, and event buffers live here.\n"],
    [paths.domains, "Host-project domain code and domain-owned resources live under this root.\n"],
    [paths.domainPrograms, "Domain-specific programs owned by the host project live here.\n"],
    [paths.domainInputs, "Domain input definitions, adapters, and fixtures owned by the host project live here.\n"],
    [paths.domainOutputs, "Domain output definitions, adapters, and fixtures owned by the host project live here.\n"],
    [paths.domainConfigs, "Domain configuration files owned by the host project live here.\n"],
    [paths.domainData, "Domain-owned data files live here.\n"],
    [paths.domainDatabases, "Domain-owned database files and migrations live here.\n"],
    [paths.recordings, "Automation Studio recordings generated by the host project live here.\n"],
    [paths.policies, "Generated policies and policy build artifacts live here.\n"],
    [paths.logs, "FluxIQ runtime and framework logs live here.\n"],
    [paths.temp, "Temporary FluxIQ working files live here.\n"]
  ];
  const guides = new Map<string, string>(guideEntries.map(([key, value]) => [path.resolve(key), value]));
  return guides.get(normalized) ?? "FluxIQ host-project folder.\n";
}
