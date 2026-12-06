import { FLUXNODE_RUNTIME_RULE, fluxNodeRuntimeSchema } from "@fluxiq/contracts/fluxnode";
import { defineEnvironment, type Environment } from "@fluxiq/contracts/environment-nodes";
import { environmentNodeRules } from "../../../runtime/environment-nodes/index.ts";
import type { FluxIQ } from "../../index.ts";
import { AutomationStudioOfflineEngineActsRegistry } from "../../../runtime/automation-runtimes/index.ts";
import { environmentRuntimeAdapter } from "../adapter/index.ts";
import { environmentClientPort } from "../client/index.ts";
import type { EnvironmentDataCaptures } from "../data/index.ts";
import { createEnvironmentDispatcher } from "../dispatch/index.ts";
import { environmentDomainIo, environmentDomainRegistration } from "../domain/index.ts";
import { environmentEvidenceRuntime, EnvironmentRunViews, environmentSystemInstructions, settledEnvironmentDispatch } from "../evidence/index.ts";
import { createEnvironmentHostRuntime, EnvironmentRunViewStore } from "../host-runtime/index.ts";
import type { JsonObject } from "../../../core/index.ts";
import { ClientGatewayRuntimeTransport } from "../../../runtime/index.ts";
import { automationStudioDomainBuildState } from "../../../runtime/flow-authoring/domain-build-state/index.ts";
import { environmentNames, type EnvironmentNames } from "../names/index.ts";
import { environmentNodeRuntime } from "../nodes/index.ts";
import { environmentOfflineEngineActs, environmentTraceStateDomain } from "../offline/index.ts";
import { environmentRecordingDomain } from "../recording/index.ts";
import { environmentClientSession, type EnvironmentViewStore } from "../views/index.ts";
import { EnvironmentRegistrationError } from "./registration-error.ts";

/**
 * Registers a defined environment with a FluxIQ instance, so it runs through
 * Core's own engine with Core-minted ids. It compiles into Core's six
 * registrations: the domain, its IO, its recording domain, the native node
 * runtime, the runtime adapter and the evidence runtime, plus the host runtime
 * (`../host-runtime/`) and the one runtime bundle for the one FluxNode runtime it
 * serves (`environment.runtime`).
 *
 * The offline engine is never left out (user, 2026-11-30): the node runtime is
 * bound the environment's half of the state engine, made from what it declares,
 * and that half its acts in the engine (`../offline/`), so every Flow on the
 * environment runs against its recordings as a Flow on any other domain does.
 *
 * It never trusts the shape it is given: the definition check (`defineEnvironment`)
 * runs again on it, so an environment that was hand-built, or default-exported
 * without being defined, is refused with the definition error before anything
 * is touched.
 *
 * Every check runs before anything is registered, so a refusal leaves the
 * instance as it was. Until Core routes by runtime (phase 2), the service has
 * one slot for an evidence runtime and one for a native node runtime, so an
 * instance takes one environment, on its active domain.
 */
export function registerEnvironment(fluxiq: FluxIQ, given: Environment): void {
  const environment = defineEnvironment(given);
  const names = environmentNames(environment);
  const rules = environmentNodeRules(environment);
  refuseUnregistrable(fluxiq, environment, names.domainId, names.adapterId);
  const port = environmentClientPort(fluxiq);
  const store = new EnvironmentRunViewStore(environment, names, port, { sessions: () => fluxiq.programs.clientGateway.snapshot().sessions, acting: () => ClientGatewayRuntimeTransport.acting() });
  const captures: EnvironmentDataCaptures = {
    available: () => fluxiq.programs.automationStudio.runDatasets.datasetCaptureWriters.available,
    reader: (projectId) => fluxiq.programs.automationStudio.runDatasets.datasetCaptureReader(projectId),
    open: (scope) => fluxiq.programs.automationStudio.runDatasets.datasetCaptureWriters.open(scope)
  };
  const dispatch = createEnvironmentDispatcher({ environment, rules, names, store, port, captures });
  const settled = settledEnvironmentDispatch({ environment, rules, names, store, dispatch });
  const nodes = environmentNodeRuntime(environment, rules, names);
  const evidence = environmentEvidenceRuntime({ environment, rules, names, store, port, dispatch, captures, views: new EnvironmentRunViews(rules, () => automationStudioDomainBuildState(fluxiq, names.domainId)) }, environmentSystemInstructions(environment));
  const host = createEnvironmentHostRuntime({ environment, rules, names, store });
  const recording = environmentRecordingDomain(environment);
  const traceState = environmentTraceStateDomain(environment, names);
  nodes.bindTraceStateDomain(names.domainId, traceState);
  AutomationStudioOfflineEngineActsRegistry.bind(traceState, environmentOfflineEngineActs(environment, rules, names, captures));
  fluxiq.runtimeBundles.register({
    runtime: environment.runtime,
    domainId: names.domainId,
    evidence,
    host,
    nodes,
    nodesIdentity: null,
    environment,
    latestView: () => {
      const session = environmentClientSession(environment, store);
      return session.ok ? session.view : undefined;
    }
  });
  fluxiq.registerDomain(environmentDomainRegistration(environment, names));
  fluxiq.registerDomainIo(environmentDomainIo({ environment, rules, names, store, dispatch: settled }));
  if (recording) fluxiq.programs.automationStudio.registerRecordingDomain(recording);
  if (fluxiq.activeDomainId === null) fluxiq.programs.automationStudio.bindIoRuntime(fluxiq.io, names.domainId);
  fluxiq.bindAutomationStudioNativeNodeRuntime(nodes);
  fluxiq.runtime.registerAdapter(environmentRuntimeAdapter(environment, names, settled));
  fluxiq.programs.automationStudio.bindLlmEvidenceRuntime(evidence);
  fluxiq.programs.automationStudio.bindHostRuntime(host);
  store.listen();
  // A trace claims a session at its first command, after the client sent the screen that command begins on: the claim records what Core holds, so no message asks the client for it (`../offline/start-view.ts`).
  fluxiq.programs.clientGateway.traceHolders.add((sessionId) => environmentHeldView(store, names, sessionId));
}

/** The session's newest view as a state update payload, for a trace's claim of the session to hold; none when the session has sent none. */
function environmentHeldView(store: EnvironmentViewStore, names: EnvironmentNames, sessionId: string): JsonObject[] {
  const view = store.latest(sessionId);
  return view === undefined ? [] : [{ metadata: { domainId: names.domainId, inputId: names.viewInput }, state: { view: view as unknown as JsonObject } }];
}

function refuseUnregistrable(fluxiq: FluxIQ, environment: Environment, domainId: string, adapterId: string): void {
  if (!fluxNodeRuntimeSchema.safeParse(environment.runtime).success) throw new EnvironmentRegistrationError("environment.register.invalid_runtime", `runtime "${environment.runtime}" is not a FluxNode runtime id. ${FLUXNODE_RUNTIME_RULE}`);
  if (fluxiq.runtimeBundles.multiple) throw new EnvironmentRegistrationError("environment.register.instance_taken", "this FluxIQ instance already has an environment registered; it binds one until Core routes by runtime.");
  if (fluxiq.activeDomainId !== null && fluxiq.activeDomainId !== domainId) {
    throw new EnvironmentRegistrationError("environment.register.other_active_domain", `this FluxIQ instance runs domain "${fluxiq.activeDomainId}"; create it with domainId "${domainId}" or none.`);
  }
  if (fluxiq.domains.maybeGet(domainId)) throw new EnvironmentRegistrationError("environment.register.domain_taken", `a domain "${domainId}" is already registered.`);
  const io = fluxiq.ioSnapshot(domainId);
  if (io.inputs.length > 0 || io.outputs.length > 0) throw new EnvironmentRegistrationError("environment.register.io_taken", `domain "${domainId}" already has IO registered.`);
  if (fluxiq.programs.automationStudio.listRecordingDomains().some((domain) => domain.domainId === domainId)) {
    throw new EnvironmentRegistrationError("environment.register.recording_taken", `a recording domain "${domainId}" is already registered.`);
  }
  if (fluxiq.runtime.adaptersList().some((adapter) => adapter.adapterId === adapterId)) throw new EnvironmentRegistrationError("environment.register.adapter_taken", `a runtime adapter "${adapterId}" is already registered.`);
}
