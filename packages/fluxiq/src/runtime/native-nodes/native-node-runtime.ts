import type { JsonObject, JsonValue } from "../../core/index.ts";
import { createElementMatcher, type ElementMatcher } from "../target-matching/index.ts";
import type { AutomationStudioFlowNode, AutomationStudioFlowScope } from "../../flows/authoring/model/index.ts";
import { AutomationStudioImporterSdkRegistry, combineAutomationStudioResolvedActionEffects, isAutomationNodeParameterStateBinding, resolveAutomationStudioNodeActionEffect, type AutomationStudioComparatorImplementation, type AutomationStudioLlmEvidenceSummary, type AutomationStudioImporterImplementationBundle, type AutomationStudioRecordingCandidateParameterNormalizer, type AutomationStudioImporterSdkManifest, type AutomationStudioNativeLogEntry, type AutomationStudioNativeNodeContext, type AutomationStudioNativeNodeImplementation, type AutomationStudioNodeDefinition, type AutomationStudioNodeRegistryResolution, type AutomationStudioRecordingMapperImplementation, type AutomationStudioResolvedActionEffect, type AutomationStudioTargetResolverImplementation } from "../../framework/automation-service/nodes/index.ts";
import type { AutomationNodeExecutionResult, AutomationNodePort } from "../../framework/automation-service/nodes/index.ts";
import { automationStudioReferenceNow } from "../reference-time/index.ts";
import { projectRuntimeTargetActionability } from "../result-control/index.ts";
import { AUTOMATION_STUDIO_DECLARED_CONSEQUENCES_METADATA_KEY } from "../../engine/automation/defensive/index.ts";
import { automationStudioResolveTargetRefresh } from "../../engine/automation/parameter-refresh/index.ts";
import type { AutomationStudioTargetRefreshResolution } from "../../engine/automation/parameter-refresh/index.ts";
import type { ClientGatewayTraceStateDomain } from "../../client-gateway/index.ts";

export type AutomationStudioNativeRuntimeGrants = {
  permissions?: Iterable<string>;
  runtimeCapabilities?: Iterable<string>;
  networkDestinations?: Iterable<string>;
  secretHandles?: Iterable<string>;
  filesystemRoots?: Iterable<string>;
  process?: boolean;
  childProcess?: boolean;
};
/**
 * What one native execution answered. `declaredOutputs` is the bound
 * definition's output ports, given beside a result the implementation produced:
 * the executor checks a route its dispatch answers against them
 * (`executor/node-execution.ts`), and an importer definition lives only here,
 * never in the builtin library the executor otherwise reads.
 */
export type AutomationStudioNativeExecution = { result: AutomationNodeExecutionResult; logs: AutomationStudioNativeLogEntry[]; declaredOutputs?: readonly AutomationNodePort[] };

/**
 * The domain's readings a registered bundle supplies, scoped to its domain and never inferred from target fields.
 * `traceStateDomain` is the domain's half of the trace state rule (`client-gateway/trace-state/`), bound with
 * `bindTraceStateDomain`; a domain with none has no simulation against a recording (Answer First, the Simulation).
 */
export type AutomationStudioDomainTargetHooks = Pick<AutomationStudioImporterImplementationBundle, "outputTargetPreparer" | "recordingEntryTargetPreparer" | "recordingTargetPolicy" | "recordingCandidateParameterNormalizer" | "recordedStepReader" | "stateElementKindReader" | "activityControlReader" | "controlWordsReader" | "controlParameterKeys"> & { traceStateDomain?: ClientGatewayTraceStateDomain };
const TARGET_HOOKS = ["outputTargetPreparer", "recordingEntryTargetPreparer", "recordingTargetPolicy", "recordingCandidateParameterNormalizer", "recordedStepReader", "stateElementKindReader", "activityControlReader", "controlWordsReader", "controlParameterKeys"] as const;

/**
 * Explicit trusted-local implementation binder. This is an authorization and
 * tracing boundary, not a security sandbox or containment mechanism.
 */
export class AutomationStudioNativeNodeRuntime {
  readonly sdk = new AutomationStudioImporterSdkRegistry();
  private readonly bindings = new Map<string, { manifest: AutomationStudioImporterSdkManifest; implementation: AutomationStudioNativeNodeImplementation }>();
  private readonly recordingMappers = new Map<string, AutomationStudioRecordingMapperImplementation>();
  private readonly targetResolvers = new Map<string, AutomationStudioTargetResolverImplementation>();
  private readonly comparators = new Map<string, AutomationStudioComparatorImplementation>();
  private readonly grants: Required<AutomationStudioNativeRuntimeGrants>;
  /** @deprecated Neutral matching only; execution contexts use registered domain matchers. */
  readonly elementMatcher = createElementMatcher();
  private readonly elementMatchers = new Map<string, ElementMatcher>();
  private readonly targetHooks = new Map<string, AutomationStudioDomainTargetHooks>();
  private readonly evidenceSummaries = new Set<AutomationStudioLlmEvidenceSummary>();

  constructor(grants: AutomationStudioNativeRuntimeGrants = {}) {
    this.grants = { permissions: [...(grants.permissions ?? [])], runtimeCapabilities: [...(grants.runtimeCapabilities ?? [])], networkDestinations: [...(grants.networkDestinations ?? [])], secretHandles: [...(grants.secretHandles ?? [])], filesystemRoots: [...(grants.filesystemRoots ?? [])], process: grants.process === true, childProcess: grants.childProcess === true };
  }

  register(manifest: AutomationStudioImporterSdkManifest, bundle: AutomationStudioImporterImplementationBundle): this {
    if (bundle.packageId !== manifest.packageId || bundle.packageVersion !== manifest.packageVersion) throw new Error("Importer implementation bundle identity/version does not match its manifest.");
    for (const node of manifest.nodes) {
      const key = node.source.kind === "importer" || node.source.kind === "code" ? node.source.implementationKey : "";
      const implementation = bundle.implementations[key];
      if (node.capabilities.executable && !implementation) throw new Error(`Missing trusted-local implementation ${key} for node ${node.id}.`);
    }
    for (const key of Object.keys(bundle.implementations)) if (!manifest.nodes.some((node) => (node.source.kind === "importer" || node.source.kind === "code") && node.source.implementationKey === key)) throw new Error(`Implementation ${key} is not declared by manifest ${manifest.packageId}.`);
    validateExtensionBindings("recording mapper", manifest.recordingMappers, bundle.recordingMappers);
    validateExtensionBindings("target resolver", manifest.targetResolvers, bundle.targetResolvers);
    validateExtensionBindings("comparator", manifest.comparators, bundle.comparators);
    for (const [nodeId, contract] of Object.entries(bundle.parameterContracts ?? {})) {
      if (!manifest.nodes.some((node) => node.id === nodeId)) throw new Error(`Parameter contract ${nodeId} is not declared by manifest ${manifest.packageId}.`);
      if (typeof contract !== "function") throw new Error(`Parameter contract ${nodeId} must be a function.`);
    }
    const registeredMatcher = this.elementMatchers.get(manifest.domainId);
    if (bundle.elementMatcher && registeredMatcher && registeredMatcher !== bundle.elementMatcher) throw new Error(`A different element matcher is already registered for domain ${manifest.domainId}.`);
    const targetHooks = mergedTargetHooks(manifest.domainId, this.targetHooks.get(manifest.domainId), bundle);
    this.sdk.register(manifest);
    if (bundle.elementMatcher) this.elementMatchers.set(manifest.domainId, bundle.elementMatcher);
    this.targetHooks.set(manifest.domainId, targetHooks);
    if (bundle.llmEvidenceSummary) this.evidenceSummaries.add(bundle.llmEvidenceSummary);
    // Bound on the registry that validation of a generated plan reads, never on the definition, which stays plain data.
    for (const [nodeId, contract] of Object.entries(bundle.parameterContracts ?? {})) this.sdk.nodes.bindParameterContract(nodeId, contract);
    for (const node of manifest.nodes) { const key = node.source.kind === "importer" || node.source.kind === "code" ? node.source.implementationKey : ""; const implementation = bundle.implementations[key]; if (implementation) this.bindings.set(node.id, { manifest, implementation }); }
    for (const [id, implementation] of Object.entries(bundle.recordingMappers ?? {})) this.recordingMappers.set(`${manifest.domainId}:${id}`, implementation);
    for (const [id, implementation] of Object.entries(bundle.targetResolvers ?? {})) this.targetResolvers.set(`${manifest.domainId}:${id}`, implementation);
    for (const [id, implementation] of Object.entries(bundle.comparators ?? {})) this.comparators.set(`${manifest.domainId}:${id}`, implementation);
    return this;
  }

  /**
   * The page text a registered domain reads out of a step's evidence, for the
   * step log's `page.txt` only. Hand it to a loop as `stepLogPageText`. Nothing
   * registered, or no summary that answers, is `undefined`.
   */
  readonly stepLogPageText = (evidence: unknown): string | undefined => {
    for (const summary of this.evidenceSummaries) {
      const page = summary.pageText(evidence);
      if (page !== undefined) return page;
    }
    return undefined;
  };

  /** A matcher is scoped to one registered domain, never inferred from target fields. */
  getElementMatcher(domainId: string | null | undefined): ElementMatcher | undefined { return domainId ? this.elementMatchers.get(domainId) : undefined; }
  domainElementMatcher(domainId: string): ElementMatcher { return this.getElementMatcher(domainId) ?? unavailableElementMatcher(domainId); }
  /** Binds `domainId`'s half of the trace state rule beside its target readings. A different one already bound for the domain is refused, as for any target reading. */
  bindTraceStateDomain(domainId: string, domain: ClientGatewayTraceStateDomain): this {
    const registered = this.targetHooks.get(domainId);
    if (registered?.traceStateDomain !== undefined && registered.traceStateDomain !== domain) throw new Error(`A different traceStateDomain is already registered for domain ${domainId}.`);
    this.targetHooks.set(domainId, { ...registered, traceStateDomain: domain });
    return this;
  }
  /** A domain's target readings, none when no bundle for that domain supplied one. */
  getTargetHooks(domainId: string | null | undefined): Readonly<AutomationStudioDomainTargetHooks> | undefined { return domainId ? this.targetHooks.get(domainId) : undefined; }

  getDefinition(nodeId: string): AutomationStudioNodeDefinition | undefined { return this.sdk.nodes.get(nodeId); }
  /** Only canonical registered target-field declarations grant a refresh write-set. */
  resolveTargetRefresh(node: AutomationStudioFlowNode, parameterValues: Readonly<Record<string, JsonValue>>): AutomationStudioTargetRefreshResolution {
    try {
      return automationStudioResolveTargetRefresh(node, parameterValues, this.getDefinition(node.definitionId), this.listDefinitions());
    } catch {
      return { kind: "unreadable", reason: "registry_unreadable" };
    }
  }
  /** Only registered canonical definitions supply the runtime floor. */
  resolveActionEffect(node: AutomationStudioFlowNode, parameterValues: Readonly<Record<string, unknown>> = node.parameterValues ?? {}): AutomationStudioResolvedActionEffect | undefined {
    const definition = this.getDefinition(node.definitionId);
    const own = definition ? resolveAutomationStudioNodeActionEffect(definition, parameterValues) : undefined;
    if (node.definitionId !== "builtin.policy.action" || typeof parameterValues.outputId !== "string") return own;
    const outputId = parameterValues.outputId.trim();
    if (!outputId) return own;
    const payload = parameterValues.parameters;
    const parameters = payload && typeof payload === "object" && !Array.isArray(payload) && !isAutomationNodeParameterStateBinding(payload) ? payload as Readonly<Record<string, unknown>> : undefined;
    const matches = this.listDefinitions().filter((candidate) => candidate.outputAction?.fixedOutputId === outputId || candidate.outputAction?.allowedOutputIds?.includes(outputId));
    return combineAutomationStudioResolvedActionEffects([
      own,
      ...matches.map((candidate) => resolveAutomationStudioNodeActionEffect(candidate, parameters ?? (payload === undefined ? {} : Object.fromEntries(candidate.parameters.map((parameter) => [parameter.id, undefined])))))
    ]);
  }
  listDefinitions(): AutomationStudioNodeDefinition[] { return this.sdk.list().flatMap((manifest) => manifest.nodes); }
  getRuntimeCapabilities(): string[] { return [...this.grants.runtimeCapabilities]; }
  getRegistryResolution(scope: AutomationStudioFlowScope): AutomationStudioNodeRegistryResolution {
    return { scope: structuredClone(scope), runtimeCapabilities: [...this.grants.runtimeCapabilities], permissions: [...this.grants.permissions] };
  }
  getRecordingMapper(domainId: string, id: string): AutomationStudioRecordingMapperImplementation | undefined { return this.recordingMappers.get(`${domainId}:${id}`); }
  listRecordingMappers(domainId: string): Array<{ definition: NonNullable<AutomationStudioImporterSdkManifest["recordingMappers"]>[number]; packageId: string; packageVersion: string; implementation: AutomationStudioRecordingMapperImplementation; normalizeParameters?: AutomationStudioRecordingCandidateParameterNormalizer }> {
    return this.sdk.list().filter((manifest) => manifest.domainId === domainId).flatMap((manifest) => (manifest.recordingMappers ?? []).flatMap((definition) => {
      const implementation = this.getRecordingMapper(domainId, definition.id);
      const normalizeParameters = this.targetHooks.get(domainId)?.recordingCandidateParameterNormalizer;
      return implementation ? [{ definition, packageId: manifest.packageId, packageVersion: manifest.packageVersion, implementation, ...(normalizeParameters ? { normalizeParameters } : {}) }] : [];
    }));
  }
  getTargetResolver(domainId: string, id: string): AutomationStudioTargetResolverImplementation | undefined { return this.targetResolvers.get(`${domainId}:${id}`); }
  getComparator(domainId: string, id: string): AutomationStudioComparatorImplementation | undefined { return this.comparators.get(`${domainId}:${id}`); }

  async execute(node: AutomationStudioFlowNode, inputs: Record<string, JsonValue>, signal?: AbortSignal, hostContext?: AutomationStudioNativeNodeContext["host"]): Promise<AutomationStudioNativeExecution | undefined> {
    const definition = this.getDefinition(node.definitionId); if (!definition || (definition.source.kind !== "importer" && definition.source.kind !== "code")) return undefined;
    if (node.definitionVersion && node.definitionVersion !== definition.version) return failed(`Node ${definition.id} requires definition version ${node.definitionVersion}, but ${definition.version} is bound.`, true);
    const binding = this.bindings.get(definition.id); if (!binding) return failed(`No trusted-local implementation is bound for ${definition.id}.`, true);
    const denied = deniedRequirement(definition, this.grants); if (denied) return failed(`Native node ${definition.id} was denied ${denied}.`, true);
    const actionEffect = this.resolveActionEffect(node);
    const controller = new AbortController(); const abort = () => controller.abort(signal?.reason); signal?.addEventListener("abort", abort, { once: true }); if (signal?.aborted) controller.abort(signal.reason);
    const logs: AutomationStudioNativeLogEntry[] = [];
    const timeoutMs = readPositiveNumber(node.metadata?.timeoutMs) ?? 30_000;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const isolatedInputs = Object.fromEntries(definition.inputs.flatMap((port) => inputs[port.id] === undefined ? [] : [[port.id, inputs[port.id]]])) as Record<string, JsonValue>;
      const declaredConsequences = declaredConsequencesOf(node);
      const host = hostContext || actionEffect || declaredConsequences ? { ...hostContext, capabilityIds: [...(hostContext?.capabilityIds ?? [])], sideEffectClass: hostContext?.sideEffectClass ?? "none" } : undefined;
      if (host) {
        if (actionEffect && actionEffect.effectClass !== "observe" && (host.sideEffectClass === "none" || host.sideEffectClass === "internal")) host.sideEffectClass = "external";
        const referenceNow = automationStudioReferenceNow(host.referenceNow);
        if (referenceNow === undefined) delete host.referenceNow;
        else host.referenceNow = referenceNow;
        if (declaredConsequences === undefined) delete host.declaredConsequences;
        else host.declaredConsequences = declaredConsequences;
        Object.freeze(host);
      }
      const execution = Promise.resolve(binding.implementation({ inputs: Object.freeze(isolatedInputs), parameters: Object.freeze({ ...(node.parameterValues ?? {}) }), signal: controller.signal, grants: Object.freeze({ ...this.grants, permissions: [...this.grants.permissions], runtimeCapabilities: [...this.grants.runtimeCapabilities], networkDestinations: [...this.grants.networkDestinations], secretHandles: [...this.grants.secretHandles], filesystemRoots: [...this.grants.filesystemRoots] }), ...(host ? { host } : {}), elementMatcher: this.domainElementMatcher(binding.manifest.domainId), resolveTarget: (resolverId, target) => this.resolveTarget(binding.manifest.domainId, resolverId, target, controller.signal), log: (entry) => logs.push(redactLog(entry)) }));
      const result = await Promise.race([execution, new Promise<AutomationNodeExecutionResult>((resolve) => { timer = setTimeout(() => { resolve({ status: "failed", route: "failed", outputs: { error: `Native node exceeded ${timeoutMs}ms timeout.` } }); controller.abort(new Error("Native node timeout.")); }, timeoutMs); })]);
      const boundaryError = validateResultBoundary(definition, result); if (boundaryError) return { ...failed(boundaryError), logs };
      return { result: projectRuntimeTargetActionability(result), logs, declaredOutputs: definition.outputs };
    } catch (error) { return { ...failed(error instanceof Error ? error.message : "Native node execution failed."), logs }; }
    finally { if (timer) clearTimeout(timer); signal?.removeEventListener("abort", abort); }
}

  private async resolveTarget(domainId: string, resolverId: string, target: JsonObject, signal: AbortSignal): Promise<JsonObject | null> {
    const resolver = this.getTargetResolver(domainId, resolverId);
    if (!resolver) throw new Error(`No target resolver ${resolverId} is registered for domain ${domainId}.`);
    return await resolver(target, { signal, elementMatcher: this.domainElementMatcher(domainId) });
  }
}

function deniedRequirement(definition: AutomationStudioNodeDefinition, grants: Required<AutomationStudioNativeRuntimeGrants>): string | null {
  const permissions = new Set(grants.permissions); const capabilities = new Set(grants.runtimeCapabilities);
  for (const value of definition.safety?.requiredPermissions ?? []) if (!permissions.has(value)) return `permission ${value}`;
  for (const value of definition.requiredRuntimeCapabilities ?? []) if (!capabilities.has(value)) return `runtime capability ${value}`;
  const requirement = definition.safety?.runtime; if (!requirement) return null;
  return missing("network destination", requirement.networkDestinations, grants.networkDestinations) ?? missing("secret handle", requirement.secretHandles, grants.secretHandles) ?? missing("filesystem root", requirement.filesystemRoots, grants.filesystemRoots) ?? (requirement.process && !grants.process ? "process access" : null) ?? (requirement.childProcess && !grants.childProcess ? "child-process access" : null);
}
/** What the node's own step declared, and never what a host handed over; a declaration, or an entry of one, that cannot be read permits nothing. */
function declaredConsequencesOf(node: AutomationStudioFlowNode): readonly string[] | undefined {
  const declared = node.metadata?.[AUTOMATION_STUDIO_DECLARED_CONSEQUENCES_METADATA_KEY];
  if (declared === undefined || declared === null) return undefined;
  return Object.freeze(Array.isArray(declared) ? declared.filter((entry): entry is string => typeof entry === "string") : []);
}
function missing(label: string, required: string[] | undefined, granted: Iterable<string>): string | null { const values = new Set(granted); const value = required?.find((item) => !values.has(item)); return value ? `${label} ${value}` : null; }
function validateResultBoundary(definition: AutomationStudioNodeDefinition, result: AutomationNodeExecutionResult): string | null {
  const allowed = new Set(definition.outputs.map((port) => port.id)); for (const output of Object.keys(result.outputs ?? {})) if (!allowed.has(output) && output !== "error") return `Native node returned undeclared output ${output}.`;
  for (const effect of result.effects ?? []) if (effect.type === "policy.output.dispatch") {
    if (definition.source.kind === "code") return "Code Nodes cannot dispatch importer output actions.";
    if (!definition.outputAction) return "Importer node emitted an output action without a declared outputAction contract.";
    const payload = effect.payload as JsonObject | undefined; const outputId = typeof payload?.outputId === "string" ? payload.outputId : "";
    if (definition.outputAction.fixedOutputId && outputId !== definition.outputAction.fixedOutputId) return `Importer node attempted undeclared output ${outputId}.`;
    if (definition.outputAction.allowedOutputIds && !definition.outputAction.allowedOutputIds.includes(outputId)) return `Importer node attempted undeclared output ${outputId}.`;
  }
  return null;
}
function redactLog(entry: AutomationStudioNativeLogEntry): AutomationStudioNativeLogEntry { return { level: entry.level, message: entry.message.slice(0, 2_000), ...(entry.data ? { data: redactObject(entry.data) } : {}) }; }
function redactObject(value: JsonObject): JsonObject { return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, /secret|token|password|credential|authorization/i.test(key) ? "[REDACTED]" : item])) as JsonObject; }
function failed(message: string, unacted = false): AutomationStudioNativeExecution {
  const result: AutomationNodeExecutionResult = { status: "failed", route: "failed", outputs: { error: message } };
  if (unacted) result.failure = { category: "graph_validation_or_unknown_node", code: "executor.native.refused", retryable: false, stage: "dispatch", effect: "unacted" };
  return { result, logs: [] };
}
function readPositiveNumber(value: unknown): number | undefined { return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined; }
function validateExtensionBindings(label: string, definitions: Array<{ id: string }> | undefined, implementations: Record<string, unknown> | undefined): void { const declared = new Set((definitions ?? []).map((item) => item.id)); const bound = new Set(Object.keys(implementations ?? {})); for (const id of bound) if (!declared.has(id)) throw new Error(`Implementation ${id} is not declared as an importer ${label}.`); for (const id of declared) if (!bound.has(id)) throw new Error(`Missing importer ${label} implementation ${id}.`); }

function mergedTargetHooks(domainId: string, registered: AutomationStudioDomainTargetHooks | undefined, bundle: AutomationStudioImporterImplementationBundle): AutomationStudioDomainTargetHooks {
  const merged: Record<string, unknown> = { ...registered };
  for (const key of TARGET_HOOKS) {
    const hook = bundle[key];
    if (hook === undefined) continue;
    if (merged[key] !== undefined && merged[key] !== hook) throw new Error(`A different ${key} is already registered for domain ${domainId}.`);
    merged[key] = hook;
  }
  return merged as AutomationStudioDomainTargetHooks;
}

function unavailableElementMatcher(domainId: string): ElementMatcher {
  const unavailable = (): never => { throw new Error(`No element matcher is registered for domain ${domainId}. Register an explicit domain matcher before resolving targets.`); };
  return { weights: Object.freeze({ ...createElementMatcher().weights }), scoreCandidate: unavailable, scoreCandidates: unavailable, bestCandidate: unavailable, candidatesFromStateSnapshot: unavailable };
}
