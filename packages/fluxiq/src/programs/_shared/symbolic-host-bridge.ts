// Bridges FluxIQ's GlobalProgramRuntime to the reusable `FluxNodeSymbolicHost`
// using the runtime's own `ClientGatewayRuntimeTransport` and `ClientGatewayService`.
// Auto-discovers mounted `.fxkm` model packs without failing startup when none exist,
// tracks client-reported `EnvironmentView` state updates with secrets stripped, and
// dispatches symbolic actions over the same gateway channel as standard runs.

import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  checkEnvironmentView,
  environmentViewSchema,
  environmentViewWithoutSecrets,
  type Environment,
  type EnvironmentView
} from "@fluxiq/contracts/environment-nodes";
import type { ClientGatewayService, ClientGatewaySession } from "../../client-gateway/index.ts";
import type { JsonObject, JsonValue } from "../../core/index.ts";
import type { FluxIQHostPaths } from "../../framework/index.ts";
import {
  createFluxNodeSymbolicHost,
  type FluxNodeSymbolicEngineLog,
  type FluxNodeSymbolicHost,
  type SymbolicCompiledFlowStore,
  type SymbolicLlmCompleter
} from "../../framework/automation-service/service/fluxnode/symbolic/index.ts";
import type { OpenLayeredModelDatabaseInput } from "../../framework/persistence/automation/connections/model-db/index.ts";
import type { AutomationStudioRuntimeBundles } from "../../runtime/automation-runtimes/index.ts";
import type {
  SymbolicActionDispatchRequest,
  SymbolicActionDispatchResult
} from "../../runtime/connections/index.ts";
import { ClientGatewayRuntimeTransport, type FluxIQRuntimeCommand } from "../../runtime/index.ts";
import { AutomationStudioHostLeaseScope } from "../../runtime/project-agents/host-resources/index.ts";

const GLOBAL_MODEL_FILENAME = "global-model.fxkm";
const ENV_MODEL_PREFIX = "env-";
const ENV_MODEL_SUFFIX = ".fxkm";
const DEFAULT_CORE_REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../../.."
);

/** Environment lookup surface passed to `createGlobalProgramRuntime`. */
export type GlobalProgramSymbolicEnvironments = {
  environmentOf(runtime: string): Environment | undefined;
  viewOf?(runtime: string): EnvironmentView | undefined;
};

/** Inputs for locating L1 global and L2 environment `.fxkm` model packs. */
export type DiscoverSymbolicModelPathsInput = {
  readonly paths?: Pick<FluxIQHostPaths, "root" | "fluxiq"> | undefined;
  readonly env?: Readonly<Record<string, string | undefined>> | undefined;
  readonly coreRepoRoot?: string | undefined;
};

/** Options for constructing the production symbolic host bound to a program runtime. */
export type CreateGlobalProgramSymbolicHostOptions = {
  readonly paths?: Pick<FluxIQHostPaths, "root" | "fluxiq" | "domainId"> | undefined;
  readonly clientGateway: ClientGatewayService;
  readonly transport: ClientGatewayRuntimeTransport;
  readonly runtimeBundles?: AutomationStudioRuntimeBundles | undefined;
  readonly fluxNodeEnvironments?: GlobalProgramSymbolicEnvironments | undefined;
  readonly env?: Readonly<Record<string, string | undefined>> | undefined;
  readonly coreRepoRoot?: string | undefined;
  readonly flowStore?: SymbolicCompiledFlowStore | undefined;
  readonly onEngineLog?: ((entry: FluxNodeSymbolicEngineLog) => void) | undefined;
  readonly llmCompleter?: SymbolicLlmCompleter | undefined;
};

/**
 * Discovers available `.fxkm` model packs for a host runtime:
 * - `globalPath`: checks `FLUXIQ_GLOBAL_MODEL_FXKM`, `<paths.root>/.fluxiq/models/global-model.fxkm`,
 *   `<paths.fluxiq>/models/global-model.fxkm`, and fallback `<coreRepoRoot>/.fluxiq/models/global-model.fxkm`.
 * - `envPaths`: collects `FLUXIQ_ENV_MODEL_FXKM` entries and any `env-*.fxkm` files under
 *   `<paths.root>/.fluxiq/models/` (and `<paths.fluxiq>/models/` when distinct).
 * Returns `undefined` when no global `.fxkm` pack exists.
 */
export function discoverSymbolicModelPaths(
  input: DiscoverSymbolicModelPathsInput = {}
): OpenLayeredModelDatabaseInput | undefined {
  const env = input.env ?? process.env;
  const coreRepoRoot = path.resolve(input.coreRepoRoot ?? DEFAULT_CORE_REPO_ROOT);
  const hostRoot = input.paths?.root ? path.resolve(input.paths.root) : undefined;
  const fluxiqDir = input.paths?.fluxiq ? path.resolve(input.paths.fluxiq) : undefined;

  const globalCandidates = [
    nonEmptyEnvPath(env["FLUXIQ_GLOBAL_MODEL_FXKM"]),
    hostRoot ? path.join(hostRoot, ".fluxiq", "models", GLOBAL_MODEL_FILENAME) : undefined,
    fluxiqDir ? path.join(fluxiqDir, "models", GLOBAL_MODEL_FILENAME) : undefined,
    path.join(coreRepoRoot, ".fluxiq", "models", GLOBAL_MODEL_FILENAME)
  ];
  const globalPath = globalCandidates.find(
    (candidate): candidate is string => candidate !== undefined && existsSync(candidate)
  );
  if (globalPath === undefined) return undefined;

  const envPaths = collectEnvModelPaths({ env, hostRoot, fluxiqDir });
  return {
    globalPath,
    ...(envPaths.length > 0 ? { envPaths } : {})
  };
}

/**
 * Creates a live `FluxNodeSymbolicHost` wired to the runtime's existing
 * `ClientGatewayService` and `ClientGatewayRuntimeTransport`, or returns
 * `undefined` when no global `.fxkm` model pack is available.
 */
export function createGlobalProgramSymbolicHost(
  options: CreateGlobalProgramSymbolicHostOptions
): FluxNodeSymbolicHost | undefined {
  const modelDbPaths = discoverSymbolicModelPaths({
    paths: options.paths,
    env: options.env,
    coreRepoRoot: options.coreRepoRoot
  });
  if (modelDbPaths === undefined) return undefined;

  const latestViews = new Map<string, Map<string, EnvironmentView>>();
  const unsubscribeEvents = options.clientGateway.onEvent((event) => {
    if (event.type === "session.disconnected") {
      latestViews.delete(event.session.sessionId);
      return;
    }
    if (event.type !== "client.state_update") return;
    const payload = event.message.payload;
    const domainId = payload.metadata?.domainId;
    const inputId = payload.metadata?.inputId;
    if (typeof domainId !== "string" || domainId.length === 0) return;
    if (inputId !== `${domainId}.view`) return;
    const sanitized = parseSanitizedView(payload.state?.view);
    if (sanitized === undefined) return;
    recordSessionView(latestViews, event.session.sessionId, domainId, sanitized);
  });

  const host = createFluxNodeSymbolicHost({
    modelDbPaths,
    ...(options.flowStore !== undefined ? { flowStore: options.flowStore } : {}),
    ...(options.onEngineLog !== undefined ? { onEngineLog: options.onEngineLog } : {}),
    ...(options.llmCompleter !== undefined ? { llmCompleter: options.llmCompleter } : {}),
    resolveEnvironment: (request) => {
      const environment = resolveRegisteredEnvironment(options, request.spec.runtime, request.runtime?.environment);
      if (environment === undefined) {
        throw new Error(
          `symbolic_environment_unavailable: No registered Environment serves runtime "${request.spec.runtime}".`
        );
      }
      const domainId = environment.id;
      let boundSessionId: string | undefined;

      const pickSession = (): ClientGatewaySession | undefined => {
        const selected = selectReadyDomainSession(options.clientGateway, domainId, boundSessionId);
        if (selected !== undefined) boundSessionId = selected.sessionId;
        return selected;
      };

      const readBundleView = (): EnvironmentView | undefined => {
        const raw =
          request.runtime?.latestView?.() ??
          options.fluxNodeEnvironments?.viewOf?.(request.spec.runtime) ??
          options.runtimeBundles?.forRuntime(request.spec.runtime)?.latestView?.();
        return raw === undefined ? undefined : parseSanitizedView(raw);
      };

      return {
        environment,
        getView: () => {
          const session = pickSession();
          if (session === undefined) {
            throw new Error(
              `symbolic_client_unavailable: No ready client session serves domain "${domainId}".`
            );
          }
          const view = latestViews.get(session.sessionId)?.get(domainId) ?? readBundleView();
          if (view === undefined) {
            throw new Error(
              `symbolic_view_unavailable: Connected client session "${session.sessionId}" for domain "${domainId}" has not sent a "${environment.words.view}" state update yet.`
            );
          }
          const checked = checkEnvironmentView(environment, view);
          if (!checked.ok) {
            const firstIssue = checked.issues[0];
            throw new Error(
              `symbolic_view_invalid: ${firstIssue?.code ?? "invalid_view"}: ${firstIssue?.message ?? "View does not match environment definition."}`
            );
          }
          return view;
        },
        dispatch: async (dispatchReq: SymbolicActionDispatchRequest): Promise<SymbolicActionDispatchResult> => {
          const session = pickSession();
          if (session === undefined) {
            return {
              ok: false,
              error: `symbolic_client_unavailable: No ready client session serves domain "${domainId}".`
            };
          }
          const actionDef = Object.hasOwn(environment.actions, dispatchReq.action)
            ? environment.actions[dispatchReq.action]
            : undefined;
          const actionType = `${domainId}.${dispatchReq.action}`;
          const lasting = dispatchReq.safety === "lasting" || actionDef?.lasting !== undefined;
          const command: FluxIQRuntimeCommand = {
            kind: "execute_action",
            domainId,
            actionType,
            outputId: actionType,
            parameters: dispatchReq.params,
            lasting,
            ...(dispatchReq.targetRef !== undefined ? { target: { ref: dispatchReq.targetRef } } : {}),
            ...(actionDef?.timeoutMs !== undefined ? { timeoutMs: actionDef.timeoutMs } : {})
          };
          const result = await options.transport.dispatch(command, {
            preferredSessionId: session.sessionId
          });
          const nextView = readValidatedReplyView(environment, result.payload?.view);
          if (nextView !== undefined) {
            recordSessionView(latestViews, session.sessionId, domainId, nextView);
          }
          const hasData =
            result.payload !== undefined &&
            Object.hasOwn(result.payload, "data") &&
            result.payload.data !== undefined;
          const ok = result.status === "succeeded";
          const error = ok
            ? undefined
            : (result.error ?? result.message ?? `Action "${actionType}" ended with status "${result.status}".`);
          return {
            ok,
            ...(nextView !== undefined ? { view: nextView } : {}),
            ...(hasData ? { data: result.payload!.data as JsonValue } : {}),
            ...(error !== undefined ? { error } : {}),
            ...(actionDef?.lasting !== undefined ? { lasting: actionDef.lasting } : {})
          };
        }
      };
    }
  });

  return {
    flowStore: host.flowStore,
    prepare: (request) => host.prepare(request),
    close: async () => {
      unsubscribeEvents();
      latestViews.clear();
      await host.close();
    }
  };
}

function collectEnvModelPaths(input: {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly hostRoot: string | undefined;
  readonly fluxiqDir: string | undefined;
}): string[] {
  const seen = new Set<string>();
  const add = (candidate: string): void => {
    const resolved = path.resolve(candidate);
    if (existsSync(resolved)) seen.add(resolved);
  };

  const explicit = input.env["FLUXIQ_ENV_MODEL_FXKM"]?.trim();
  if (explicit) {
    if (existsSync(explicit)) {
      add(explicit);
    } else {
      for (const segment of explicit.split(path.delimiter)) {
        const trimmed = segment.trim();
        if (trimmed.length > 0) add(trimmed);
      }
    }
  }

  const dirs = new Set<string>();
  if (input.hostRoot !== undefined) dirs.add(path.join(input.hostRoot, ".fluxiq", "models"));
  if (input.fluxiqDir !== undefined) dirs.add(path.join(input.fluxiqDir, "models"));
  for (const dir of dirs) {
    if (!existsSync(dir)) continue;
    let entries: string[];
    try {
      entries = readdirSync(dir);
    } catch {
      continue;
    }
    const matching = entries
      .filter((name) => name.startsWith(ENV_MODEL_PREFIX) && name.endsWith(ENV_MODEL_SUFFIX))
      .sort((a, b) => a.localeCompare(b));
    for (const name of matching) add(path.join(dir, name));
  }

  return [...seen];
}

function nonEmptyEnvPath(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? path.resolve(trimmed) : undefined;
}

function resolveRegisteredEnvironment(
  options: CreateGlobalProgramSymbolicHostOptions,
  runtimeId: string,
  fromRequest: Environment | undefined
): Environment | undefined {
  if (fromRequest !== undefined) return fromRequest;
  const fromPort = options.fluxNodeEnvironments?.environmentOf(runtimeId);
  if (fromPort !== undefined) return fromPort;
  const fromBundles = options.runtimeBundles?.forRuntime(runtimeId)?.environment;
  if (fromBundles !== undefined) return fromBundles;
  const activeDomainId = options.paths?.domainId;
  return activeDomainId ? options.runtimeBundles?.forDomain(activeDomainId)?.environment : undefined;
}

function selectReadyDomainSession(
  gateway: ClientGatewayService,
  domainId: string,
  preferredSessionId: string | undefined
): ClientGatewaySession | undefined {
  const acting = ClientGatewayRuntimeTransport.acting();
  const leased = AutomationStudioHostLeaseScope.current()?.sessionId;
  const ready = gateway.snapshot().sessions
    .filter((session) => session.status === "ready" && session.disconnectedAt === undefined && !session.activeRecordingId)
    .filter((session) => (leased === undefined ? session.managedHostId === undefined : session.sessionId === leased))
    .filter(
      (session) =>
        acting === undefined ||
        ((acting.sessionId === undefined || session.sessionId === acting.sessionId) &&
          (acting.operatorUserId === undefined || session.operatorUserId === acting.operatorUserId))
    )
    .filter((session) => sessionServesDomain(session, domainId))
    .reverse()
    .sort((left, right) => right.connectedAt - left.connectedAt);

  if (preferredSessionId !== undefined) {
    const pinned = ready.find((session) => session.sessionId === preferredSessionId);
    if (pinned !== undefined) return pinned;
  }
  return ready[0];
}

function sessionServesDomain(session: ClientGatewaySession, domainId: string): boolean {
  if (domainIdFromMetadata(session.metadata) === domainId) return true;
  return session.capabilities.some((capability) => domainIdFromMetadata(capability.metadata) === domainId);
}

function domainIdFromMetadata(metadata: JsonObject | undefined): string | undefined {
  const value = metadata?.domainId;
  return typeof value === "string" ? value : undefined;
}

function parseSanitizedView(raw: unknown): EnvironmentView | undefined {
  const parsed = environmentViewSchema.safeParse(raw);
  if (!parsed.success) return undefined;
  return environmentViewWithoutSecrets(parsed.data as EnvironmentView);
}

function readValidatedReplyView(environment: Environment, raw: unknown): EnvironmentView | undefined {
  const sanitized = parseSanitizedView(raw);
  if (sanitized === undefined) return undefined;
  return checkEnvironmentView(environment, sanitized).ok ? sanitized : undefined;
}

function recordSessionView(
  store: Map<string, Map<string, EnvironmentView>>,
  sessionId: string,
  domainId: string,
  view: EnvironmentView
): void {
  let byDomain = store.get(sessionId);
  if (byDomain === undefined) {
    byDomain = new Map<string, EnvironmentView>();
    store.set(sessionId, byDomain);
  }
  byDomain.set(domainId, view);
}
