import { createHash } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import type { ActionSafetyLevel, ConnectionRule, ContrastiveProofTree, FactTerm, KnowledgePack, KnowledgePackDigestInput, SymbolicObservation, TransitionExpectation, TransitionRule, ViewStateDiff } from "@fluxiq/contracts/connections";
import { computeKnowledgePackDigest, serializeCanonicalJson } from "@fluxiq/contracts/connections";
import type { JsonValue } from "@fluxiq/contracts/core";
import { environmentActionNodeParams, environmentViewWithoutSecrets, isAttributeExposedToReasoner, isEnvironmentNodeAttributeShown, type Environment, type EnvironmentActionCall, type EnvironmentNodeAttributeMap, type EnvironmentNodeAttributeValue, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import {
  checkSingleExpectation, classifyExecutionOutcome, compareCodeUnits, compileContrastiveDemoRule, consolidateRulesOffline,
  detectRulePrivacyViolations, evaluateAndPromoteRule, getEvidenceGradeRank, groundAttributeText, induceTransitionRuleFromSamples,
  ingestEnvironmentView, isEnvironmentFaultErrorKind, isSecretAttributeName, runStratifiedInference, specializeRuleFromCounterexample,
  substituteTerm, type Bindings, type CompiledKnowledgeBase, type ContrastiveDemoCompileResult,
  type DemonstratedAction, type ExecutionOutcomeClassification, type ExploratoryProgressSample, type ObservedTransitionOutcome,
  type ObservedTransitionSample, type SleepConsolidationInput, type SleepConsolidationReport, type SymbolicFluxNodeTraceRecording
} from "../../../../../runtime/connections/index.ts";
import { decodeRuleFromFxkm, encodeRuleForFxkm, resolveWorkspaceDirPath, type LayeredModelDatabase, type LayeredModelStats } from "../../../../persistence/automation/connections/model-db/index.ts";
import type { FluxNodeSymbolicEngineLog } from "./default-host.ts";

/** One verified teacher-guided or human-guided step eligible for 1-shot L2.5 compilation. */
export type GuidedDemoStepInput = {
  readonly beforeView: EnvironmentView; readonly chosenAction: DemonstratedAction; readonly afterView: EnvironmentView;
  readonly proofTree?: ContrastiveProofTree | undefined; readonly source?: string | undefined;
  readonly ruleId?: string | undefined; readonly name?: string | undefined; readonly description?: string | undefined;
  readonly minSafety?: ActionSafetyLevel | undefined; readonly nowMs?: number | undefined;
};

/** Inputs for inducing, verifying, and persisting L2.5 rules from a verified recording. */
export type LearnToL25FromRecordingsInput = {
  readonly activeDb: LayeredModelDatabase | undefined; readonly environment: Environment; readonly kb: CompiledKnowledgeBase;
  readonly recordings: readonly SymbolicFluxNodeTraceRecording[]; readonly guidedSteps?: readonly GuidedDemoStepInput[] | undefined;
  readonly flowId: string; readonly goalId: string | undefined; readonly secretInputNames: readonly string[];
  readonly inputBindings?: Readonly<Record<string, JsonValue>> | undefined;
  readonly onLog: (entry: FluxNodeSymbolicEngineLog) => void; readonly onLearned?: (() => void) | undefined;
  readonly nowMs?: number | undefined;
};

/** Inputs for 1-shot compilation and workspace persistence of one teacher or demo step. */
export type DistillContrastiveDemoInput = GuidedDemoStepInput &
  Omit<LearnToL25FromRecordingsInput, "recordings" | "guidedSteps" | "inputBindings" | "goalId" | "onLog"> &
  { readonly goalId?: string | undefined; readonly onLog?: ((entry: FluxNodeSymbolicEngineLog) => void) | undefined };

/** Outcome of compiling, privacy-checking, deduplicating, and optionally persisting one demo rule. */
export type DistillContrastiveDemoResult = {
  readonly ok: boolean; readonly persisted: boolean; readonly deduplicated: boolean;
  readonly rule?: TransitionRule | undefined; readonly compileResult: ContrastiveDemoCompileResult;
  readonly reasons: readonly string[];
};

/** Options forwarded to offline sleep-phase workspace rule consolidation. */
export type WorkspaceConsolidationOptions = Omit<SleepConsolidationInput, "rules">;

/** Inputs for online L2.5 induction from one verified exploratory-progress probe sample. */
export type LearnExploratoryProgressInput =
  Omit<LearnToL25FromRecordingsInput, "recordings" | "guidedSteps" | "nowMs"> &
  { readonly nowMs?: (() => number) | number | undefined };

type SampleGroup = { readonly groupKey: string; readonly action: string; readonly samples: ObservedTransitionSample[] };
type SafeSampleEntry = { readonly sample: ObservedTransitionSample; readonly classification: ExecutionOutcomeClassification; readonly winningRuleId?: string };
type DemoCompileContext = {
  readonly environment: Environment; readonly kb: CompiledKnowledgeBase; readonly secrets: ReadonlySet<string>;
  readonly existingRules: readonly ConnectionRule[]; readonly existingById: ReadonlyMap<string, ConnectionRule>;
  readonly fallbackNowMs?: number | undefined;
};
type LogTarget = {
  readonly flowId: string; readonly environment: Environment;
  readonly goalId?: string | undefined; readonly onLog?: ((entry: FluxNodeSymbolicEngineLog) => void) | undefined;
};

const ORIGIN_AUTHORITY_RE = /^([a-z][a-z0-9+.-]*):\/\/([^/?#\s\\]+)/iu;
const PORT_DIGITS_RE = /^\d+$/u;
const BLOCKED_ORIGIN_SCHEMES = new Set(["javascript", "data", "mailto", "blob"]);
const OVERLAY_PREDICATES = new Set(["overlay_active", "dialog_active", "modal_active", "overlay_present", "dialog_open", "modal_open"]);
const OVERLAY_VIEW_STATES = new Set(["overlay", "dialog", "modal", "popup", "popover", "cookie_banner", "interstitial"]);
const OVERLAY_ROLES = new Set(["dialog", "alertdialog", "modal", "popover", "overlay"]);
const CONTEXT_QUORUM_FOR_PROMOTION = 2;
const SAFETY_RANK: Readonly<Record<ActionSafetyLevel, number>> = { read_only: 0, reversible: 1, lasting: 2 };

const sanitizeSegment = (raw: string): string =>
  raw.toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/^_+|_+$/g, "") || "item";
const isPrimitive = (value: JsonValue | undefined): value is string | number | boolean | null =>
  value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean";
const isSecretTermName = (secrets: ReadonlySet<string>, name: string): boolean => {
  const key = name.startsWith("$") ? name.slice(1) : name;
  return secrets.has(key) || isSecretAttributeName(key);
};
const isSafeAttrKey = (env: Environment, secrets: ReadonlySet<string>, key: string): boolean => {
  if (secrets.has(key) || isSecretAttributeName(key)) return false;
  const decl = env.attributes[key];
  return decl !== undefined && isAttributeExposedToReasoner(decl) && isEnvironmentNodeAttributeShown(decl);
};
const demoRuleSignature = (rule: TransitionRule): string =>
  serializeCanonicalJson({ when: rule.when, do: rule.do, expect: rule.expect });
const emitFallback = (target: LogTarget, reason: string): void => {
  target.onLog?.({
    event: "fallback", engine: "compiled_flow_verifier", flowId: target.flowId, environmentId: target.environment.id,
    ...(target.goalId !== undefined ? { goalId: target.goalId } : {}), reason
  });
};
const emitLearned = (target: LogTarget, ruleIds: readonly string[], rulesPromoted: number): void => {
  target.onLog?.({
    event: "l25_learned", engine: "compiled_flow_verifier", flowId: target.flowId, environmentId: target.environment.id,
    ...(target.goalId !== undefined ? { goalId: target.goalId } : {}),
    rulesLearned: ruleIds.length, rulesPromoted, ruleIds
  });
};
const upsertLocalRule = (existingRules: ConnectionRule[], existingById: Map<string, ConnectionRule>, rule: TransitionRule): void => {
  existingById.set(rule.id, rule);
  const idx = existingRules.findIndex((r) => r.id === rule.id);
  if (idx >= 0) existingRules[idx] = rule;
  else existingRules.push(rule);
};

/** Extracts a sanitized `scheme://host[:port]` context key without retaining userinfo, path, query, or tokens. */
export function extractSanitizedOriginKey(rawUrl: string): string | undefined {
  const match = ORIGIN_AUTHORITY_RE.exec(rawUrl.trim());
  if (match === null) return undefined;
  const scheme = match[1]?.toLowerCase();
  const rawAuthority = match[2];
  if (scheme === undefined || rawAuthority === undefined || BLOCKED_ORIGIN_SCHEMES.has(scheme)) return undefined;
  const hostPort = rawAuthority.slice(rawAuthority.lastIndexOf("@") + 1);
  if (hostPort.length === 0 || /[\u0000-\u001f\u007f]/u.test(hostPort)) return undefined;
  let host: string;
  let port = "";
  if (hostPort.startsWith("[")) {
    const closeIdx = hostPort.indexOf("]");
    if (closeIdx <= 1) return undefined;
    host = hostPort.slice(0, closeIdx + 1).toLowerCase();
    const rest = hostPort.slice(closeIdx + 1);
    if (rest.length > 0 && !rest.startsWith(":")) return undefined;
    port = rest.slice(1);
  } else {
    const colonIdx = hostPort.lastIndexOf(":");
    host = (colonIdx !== -1 ? hostPort.slice(0, colonIdx) : hostPort).toLowerCase();
    port = colonIdx !== -1 ? hostPort.slice(colonIdx + 1) : "";
  }
  if (port.length > 0 && (!PORT_DIGITS_RE.test(port) || Number(port) > 65535)) return undefined;
  if (host.length === 0 || host.includes("://")) return undefined;
  const isDefaultPort = (scheme === "http" && port === "80") || (scheme === "https" && port === "443");
  return `${scheme}://${host}${port.length > 0 && !isDefaultPort ? `:${port}` : ""}`;
}

function deriveContextKey(context: Readonly<Record<string, string>>, environmentId: string): string {
  const screen = context.screen?.trim();
  if (screen !== undefined && screen.length > 0) return screen;
  const rawUrl = context.url?.trim();
  return (rawUrl !== undefined && rawUrl.length > 0 ? extractSanitizedOriginKey(rawUrl) : undefined) ?? environmentId;
}

const filterSafeObs = (
  env: Environment, secrets: ReadonlySet<string>, clientRefs: ReadonlySet<string>,
  obs: readonly ObservedTransitionSample["beforeObservations"][number][]
) => obs.filter((o) => {
  if (o.predicate === "node_attr" || o.predicate === "attr_changed") {
    const attrArg = o.args[1];
    const valArg = o.args[2];
    if (attrArg?.kind !== "literal" || typeof attrArg.value !== "string" || !isSafeAttrKey(env, secrets, attrArg.value)) return false;
    return !(valArg?.kind === "literal" && typeof valArg.value === "string" && clientRefs.has(valArg.value));
  }
  if (o.predicate === "view_context") {
    const fieldArg = o.args[0];
    return fieldArg?.kind === "literal" && typeof fieldArg.value === "string" && fieldArg.value !== "url" && !secrets.has(fieldArg.value) && !isSecretAttributeName(fieldArg.value);
  }
  if (o.predicate === "phrase_concept") {
    const conceptArg = o.args[1];
    return conceptArg?.kind === "literal" && typeof conceptArg.value === "string" && !secrets.has(conceptArg.value) && !isSecretAttributeName(conceptArg.value) && !clientRefs.has(conceptArg.value);
  }
  return true;
});

function hasWritableL25Workspace(stats: LayeredModelStats): boolean {
  for (const layer of stats.layers) {
    if (layer.layer !== "l2_5_workspace") continue;
    if (existsSync(layer.filePath) && statSync(layer.filePath).isDirectory()) return true;
    const companionWal = resolveWorkspaceDirPath(layer.filePath);
    if (existsSync(companionWal) && statSync(companionWal).isDirectory()) return true;
  }
  return false;
}

function collectClientRefs(view: EnvironmentView, refs: Set<string>): void {
  const pending = [...view.nodes];
  while (pending.length > 0) {
    const node = pending.pop();
    if (node === undefined) continue;
    if (typeof node.ref === "string" && node.ref.length > 0) refs.add(node.ref);
    if (Array.isArray(node.children)) pending.push(...node.children);
  }
}

function filterExposedAttributes(
  env: Environment, secrets: ReadonlySet<string>, clientRefs: ReadonlySet<string>,
  raw: Readonly<Record<string, JsonValue>> | undefined
): Readonly<Record<string, JsonValue>> | undefined {
  if (raw === undefined) return undefined;
  const out: Record<string, JsonValue> = {};
  for (const key of Object.keys(raw).sort(compareCodeUnits)) {
    const value = raw[key];
    if (!isSafeAttrKey(env, secrets, key) || !isPrimitive(value)) continue;
    if (typeof value === "string" && clientRefs.has(value)) continue;
    out[key] = value;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function filterSafePrimitiveRecord(
  secrets: ReadonlySet<string>, clientRefs: ReadonlySet<string>,
  raw: Readonly<Record<string, JsonValue>> | undefined, excludedKeys?: ReadonlySet<string>
): Readonly<Record<string, JsonValue>> | undefined {
  if (raw === undefined) return undefined;
  const out: Record<string, JsonValue> = {};
  for (const key of Object.keys(raw).sort(compareCodeUnits)) {
    const value = raw[key];
    if (secrets.has(key) || isSecretAttributeName(key) || excludedKeys?.has(key)) continue;
    if (!isPrimitive(value) || (typeof value === "string" && clientRefs.has(value))) continue;
    out[key] = value;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function filterSafeParams(
  env: Environment, actionName: string, secrets: ReadonlySet<string>,
  clientRefs: ReadonlySet<string>, raw: Readonly<Record<string, JsonValue>>
): Readonly<Record<string, JsonValue>> | undefined {
  const actionDef = Object.hasOwn(env.actions, actionName) ? env.actions[actionName] : undefined;
  const nodeParamKeys = new Set<string>(actionDef !== undefined ? environmentActionNodeParams(actionDef) : []);
  return filterSafePrimitiveRecord(secrets, clientRefs, raw, nodeParamKeys);
}

const filterSafeInputBindings = (
  secrets: ReadonlySet<string>, clientRefs: ReadonlySet<string>,
  raw: Readonly<Record<string, JsonValue>> | undefined
): Readonly<Record<string, JsonValue>> | undefined => filterSafePrimitiveRecord(secrets, clientRefs, raw);

function sanitizeDemoViewContext(view: EnvironmentView, secrets: ReadonlySet<string>): EnvironmentView {
  if (view.context === undefined) return view;
  const cleaned: Record<string, string> = {};
  for (const [key, val] of Object.entries(view.context)) {
    if (key !== "url" && !secrets.has(key) && !isSecretAttributeName(key)) cleaned[key] = val;
  }
  return { ...view, context: cleaned };
}

function termHasSecretOrRef(term: FactTerm, secrets: ReadonlySet<string>, clientRefs: ReadonlySet<string>): boolean {
  if (term.kind === "variable") return isSecretTermName(secrets, term.name);
  return term.kind === "literal" && typeof term.value === "string" && clientRefs.has(term.value);
}

function ruleHasSecretOrRefLeak(
  rule: TransitionRule, env: Environment, secrets: ReadonlySet<string>, clientRefs: ReadonlySet<string>
): boolean {
  for (const [key, term] of Object.entries(rule.do.params ?? {})) {
    if (secrets.has(key) || isSecretAttributeName(key) || termHasSecretOrRef(term, secrets, clientRefs)) return true;
  }
  for (const clause of rule.when) {
    if (clause.atom.args.some((arg) => termHasSecretOrRef(arg, secrets, clientRefs))) return true;
    if (clause.atom.predicate !== "node_attr" && clause.atom.predicate !== "text_contains") continue;
    const attrArg = clause.atom.args[1];
    if (attrArg?.kind !== "literal" || typeof attrArg.value !== "string" || !isSafeAttrKey(env, secrets, attrArg.value)) return true;
  }
  for (const exp of rule.expect) {
    if (exp.kind === "attr_changed") {
      if (secrets.has(exp.attribute) || isSecretAttributeName(exp.attribute)) return true;
      if (exp.expectedValue !== undefined && termHasSecretOrRef(exp.expectedValue, secrets, clientRefs)) return true;
    } else if (exp.kind === "context_changed") {
      if (exp.field === "url" || secrets.has(exp.field) || isSecretAttributeName(exp.field)) return true;
      if (exp.expectedValue !== undefined && termHasSecretOrRef(exp.expectedValue, secrets, clientRefs)) return true;
    } else if (exp.kind === "fact") {
      if (exp.atom.args.some((arg) => termHasSecretOrRef(arg, secrets, clientRefs))) return true;
      if (exp.atom.predicate === "node_attr") {
        const attrArg = exp.atom.args[1];
        if (attrArg?.kind !== "literal" || typeof attrArg.value !== "string" || !isSafeAttrKey(env, secrets, attrArg.value)) return true;
      }
    }
  }
  return false;
}

function toAttributeValue(value: JsonValue): EnvironmentNodeAttributeValue | undefined {
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) {
    const strings = value.filter((item): item is string => typeof item === "string");
    return strings.length === value.length ? strings : undefined;
  }
  if (value !== null && typeof value === "object") {
    const record: Record<string, string> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (typeof entry !== "string") return undefined;
      record[key] = entry;
    }
    return record;
  }
  return undefined;
}

function isSafeNonLastingRecording(env: Environment, rec: SymbolicFluxNodeTraceRecording): boolean {
  if (!rec.dispatchResult.ok || rec.action.safety === "lasting" || !Object.hasOwn(env.actions, rec.action.action)) return false;
  const decl = env.actions[rec.action.action];
  if (decl === undefined || decl.lasting !== undefined || decl.consequences !== undefined) return false;
  if (env.lastingAct !== undefined) {
    const nodes: Record<string, EnvironmentNodeAttributeMap> = {};
    if (rec.action.targetNodeAttributes !== undefined) {
      const targetAttrs: EnvironmentNodeAttributeMap = {};
      for (const [k, v] of Object.entries(rec.action.targetNodeAttributes)) {
        const converted = toAttributeValue(v);
        if (converted !== undefined) targetAttrs[k] = converted;
      }
      nodes.target = targetAttrs;
    }
    const call: EnvironmentActionCall = { action: rec.action.action, params: {}, nodes };
    try {
      if (env.lastingAct(call) !== undefined) return false;
    } catch {
      return false;
    }
  }
  return true;
}

function isExpectAlreadySatisfiedBefore(
  expectation: TransitionExpectation, beforeWm: ReturnType<typeof ingestEnvironmentView>,
  bindings: Bindings, inputBindings: Readonly<Record<string, JsonValue>> | undefined, targetNodeId: string | undefined
): boolean {
  const resolveExpected = (term: FactTerm | undefined): JsonValue | undefined => {
    if (term === undefined) return undefined;
    const sub = substituteTerm(term, bindings);
    if (sub.kind === "literal") return sub.value;
    if (sub.kind === "nodeId") return sub.nodeId;
    if (inputBindings !== undefined) {
      if (Object.hasOwn(inputBindings, sub.name)) return inputBindings[sub.name];
      const stripped = sub.name.startsWith("$") ? sub.name.slice(1) : sub.name;
      if (Object.hasOwn(inputBindings, stripped)) return inputBindings[stripped];
    }
    return undefined;
  };
  if (expectation.kind === "context_changed") {
    const expected = resolveExpected(expectation.expectedValue);
    const beforeVal = beforeWm.context[expectation.field];
    return expected !== undefined && beforeVal !== undefined && serializeCanonicalJson(beforeVal) === serializeCanonicalJson(expected);
  }
  if (expectation.kind === "attr_changed") {
    const expected = resolveExpected(expectation.expectedValue);
    const resolvedTarget = substituteTerm(expectation.target, bindings);
    const nodeId = resolvedTarget.kind === "nodeId" ? resolvedTarget.nodeId : targetNodeId;
    const beforeVal = nodeId !== undefined ? beforeWm.nodes.get(nodeId)?.attributes[expectation.attribute] : undefined;
    return expected !== undefined && beforeVal !== undefined && serializeCanonicalJson(beforeVal) === serializeCanonicalJson(expected);
  }
  return false;
}

function evaluateRecordingOutcome(params: {
  readonly input: LearnToL25FromRecordingsInput; readonly rec: SymbolicFluxNodeTraceRecording;
  readonly existingById: ReadonlyMap<string, ConnectionRule>; readonly beforeWm: ReturnType<typeof ingestEnvironmentView>;
  readonly afterWm: ReturnType<typeof ingestEnvironmentView>; readonly rawDiff: ViewStateDiff;
  readonly targetNodeId: string | undefined; readonly safeTargetAttrs: Readonly<Record<string, JsonValue>> | undefined;
  readonly safeParams: Readonly<Record<string, JsonValue>> | undefined;
  readonly mergedBindings: Readonly<Record<string, JsonValue>> | undefined; readonly contextKey: string;
}): { readonly outcome: ObservedTransitionOutcome; readonly errorKind?: string; readonly winningRuleId?: string } {
  const { input, rec, existingById, beforeWm, afterWm, rawDiff, targetNodeId, safeTargetAttrs, safeParams, mergedBindings, contextKey } = params;
  const winner = rec.proofTree.winner;
  const winningRuleId = winner?.ruleId;
  if (!rec.dispatchResult.ok) {
    const errorKind = rec.dispatchResult.error;
    return {
      outcome: isEnvironmentFaultErrorKind(errorKind) ? "transport_error" : "unexpected",
      ...(errorKind !== undefined ? { errorKind } : {}), ...(winningRuleId !== undefined ? { winningRuleId } : {})
    };
  }
  if (!afterWm.settled) {
    return { outcome: "transport_error", errorKind: "view_unsettled", ...(winningRuleId !== undefined ? { winningRuleId } : {}) };
  }
  if (winner === undefined) return { outcome: "matched" };
  const rule = input.kb.rulesById.get(winner.ruleId) ?? existingById.get(winner.ruleId);
  if (rule === undefined || rule.kind !== "transition" || rule.expect.length === 0) return { outcome: "matched", winningRuleId: winner.ruleId };
  const evalAfterObs: SymbolicObservation[] = [...afterWm.observations];
  if (rule.expect.some((exp) => exp.kind === "fact")) {
    const afterInference = runStratifiedInference({
      kb: input.kb, workingMemory: afterWm, ...(mergedBindings !== undefined ? { inputBindings: mergedBindings } : {})
    });
    for (const fact of afterInference.derivedFacts) {
      evalAfterObs.push({
        id: `derived:${fact.id}`, predicate: fact.predicate, args: [...fact.args], truth: fact.truth,
        stepIndex: afterWm.stepIndex, observedAtMs: afterWm.observedAtMs, evidenceGrade: fact.evidenceGrade, source: fact.ruleId
      });
    }
  }
  const evalSample: ObservedTransitionSample = {
    sampleId: `eval:${String(rec.stepIndex)}:${winner.ruleId}`, contextKey, beforeObservations: beforeWm.observations, action: rec.action.action,
    ...(targetNodeId !== undefined ? { targetNodeId } : {}), ...(safeTargetAttrs !== undefined ? { targetAttributes: safeTargetAttrs } : {}),
    ...(safeParams !== undefined ? { params: safeParams } : {}), ...(mergedBindings !== undefined ? { inputBindings: mergedBindings } : {}),
    afterObservations: evalAfterObs, stateDiff: rawDiff, outcome: "matched", observedAtMs: rec.recordedAtMs
  };
  const anyExpectFailed = rule.expect.some((expectation) => {
    if (isExpectAlreadySatisfiedBefore(expectation, beforeWm, winner.bindings, mergedBindings, targetNodeId)) return false;
    return !checkSingleExpectation(expectation, evalSample, winner.bindings).ok;
  });
  return { outcome: anyExpectFailed ? "unexpected" : "matched", winningRuleId: winner.ruleId };
}

function buildSafeSamples(
  input: LearnToL25FromRecordingsInput, existingById: ReadonlyMap<string, ConnectionRule>,
  secrets: ReadonlySet<string>, clientRefs: Set<string>, requireNonLasting: boolean
): SafeSampleEntry[] {
  const groundText: Parameters<typeof ingestEnvironmentView>[0]["groundText"] =
    input.kb.lexicon.length > 0 ? (g) => groundAttributeText({ ...g, lexicon: input.kb.lexicon }) : undefined;
  const entries: SafeSampleEntry[] = [];
  for (const rec of input.recordings) {
    if (!Object.hasOwn(input.environment.actions, rec.action.action)) continue;
    if (requireNonLasting && !isSafeNonLastingRecording(input.environment, rec)) continue;
    if (!requireNonLasting && !rec.dispatchResult.ok && rec.proofTree.winner === undefined) continue;
    const beforeView = environmentViewWithoutSecrets(rec.beforeView);
    const afterView = environmentViewWithoutSecrets(rec.afterView);
    collectClientRefs(beforeView, clientRefs);
    collectClientRefs(afterView, clientRefs);
    const beforeWm = ingestEnvironmentView({
      environment: input.environment, view: beforeView, lexicon: input.kb.lexicon,
      ...(groundText !== undefined ? { groundText } : {}), viewSequence: rec.stepIndex, observedAtMs: rec.recordedAtMs
    });
    const afterWm = ingestEnvironmentView({
      environment: input.environment, view: afterView, previous: beforeWm, lexicon: input.kb.lexicon,
      ...(groundText !== undefined ? { groundText } : {}), viewSequence: rec.stepIndex + 1, observedAtMs: rec.recordedAtMs,
      ...(rec.dispatchResult.data !== undefined ? { dataReturned: rec.dispatchResult.data } : {})
    });
    const targetNodeId = rec.action.targetNodeId !== undefined && beforeWm.nodes.has(rec.action.targetNodeId) ? rec.action.targetNodeId : undefined;
    const safeTargetAttrs = filterExposedAttributes(
      input.environment, secrets, clientRefs,
      (targetNodeId !== undefined ? beforeWm.nodes.get(targetNodeId)?.attributes : undefined) ?? rec.action.targetNodeAttributes
    );
    const safeParams = filterSafeParams(input.environment, rec.action.action, secrets, clientRefs, rec.action.params);
    const recBindings = (rec as Partial<ExploratoryProgressSample>).inputBindings;
    const mergedBindings = input.inputBindings !== undefined || recBindings !== undefined ? { ...(input.inputBindings ?? {}), ...(recBindings ?? {}) } : undefined;
    const safeInputBindings = filterSafeInputBindings(secrets, clientRefs, mergedBindings);
    const contextKey = deriveContextKey(beforeWm.context, input.environment.id);
    const contextDigest = createHash("sha256").update(contextKey).digest("hex");
    const sampleDigest = createHash("sha256").update(JSON.stringify([
      input.environment.id, rec.beforeStateSignature, rec.afterStateSignature, rec.action.action, safeTargetAttrs ?? {}, safeParams ?? {}
    ])).digest("hex");
    const rawDiff = afterWm.diffFromPrevious ?? rec.diff;
    const safeDiff = {
      ...rawDiff,
      attrsChanged: rawDiff.attrsChanged.filter((change) => isSafeAttrKey(input.environment, secrets, change.attribute)),
      contextChanged: rawDiff.contextChanged.filter((change) => change.field !== "url" && !secrets.has(change.field) && !isSecretAttributeName(change.field))
    };
    const evaluated = evaluateRecordingOutcome({
      input, rec, existingById, beforeWm, afterWm, rawDiff, targetNodeId, safeTargetAttrs, safeParams, mergedBindings, contextKey
    });
    const sample: ObservedTransitionSample = {
      sampleId: `l25s_${contextDigest.slice(0, 8)}_${sampleDigest.slice(0, 12)}`, contextKey,
      beforeObservations: filterSafeObs(input.environment, secrets, clientRefs, beforeWm.observations), action: rec.action.action,
      ...(targetNodeId !== undefined ? { targetNodeId } : {}), ...(safeTargetAttrs !== undefined ? { targetAttributes: safeTargetAttrs } : {}),
      ...(safeParams !== undefined ? { params: safeParams } : {}), ...(safeInputBindings !== undefined ? { inputBindings: safeInputBindings } : {}),
      afterObservations: filterSafeObs(input.environment, secrets, clientRefs, afterWm.observations), stateDiff: safeDiff, outcome: evaluated.outcome,
      ...(evaluated.errorKind !== undefined ? { errorKind: evaluated.errorKind } : {}), observedAtMs: rec.recordedAtMs
    };
    entries.push({ sample, classification: classifyExecutionOutcome(sample), ...(evaluated.winningRuleId !== undefined ? { winningRuleId: evaluated.winningRuleId } : {}) });
  }
  return entries;
}

function extractGroupConcepts(sample: ObservedTransitionSample): string {
  const byConcept = new Map<string, number>();
  const addFromObs = (requireTarget: boolean): void => {
    for (const obs of sample.beforeObservations) {
      if (obs.truth !== "true" || obs.predicate !== "phrase_concept") continue;
      const [nodeArg, conceptArg] = obs.args;
      if (conceptArg?.kind !== "literal" || typeof conceptArg.value !== "string") continue;
      if (requireTarget && (nodeArg?.kind !== "nodeId" || nodeArg.nodeId !== sample.targetNodeId)) continue;
      const key = conceptArg.value.trim().toLowerCase();
      if (key.length === 0) continue;
      const strength = obs.matchStrength ?? 0;
      const prev = byConcept.get(key);
      if (prev === undefined || strength > prev) byConcept.set(key, strength);
    }
  };
  if (sample.targetNodeId !== undefined) addFromObs(true);
  if (byConcept.size === 0) {
    addFromObs(false);
    if (byConcept.size > 0) {
      let best = -Infinity;
      for (const strength of byConcept.values()) if (strength > best) best = strength;
      for (const [concept, strength] of byConcept) if (strength < best) byConcept.delete(concept);
    }
  }
  return [...byConcept.keys()].sort(compareCodeUnits).join(",");
}

function detectOverlayActiveFromObs(sample: ObservedTransitionSample): boolean {
  for (const obs of sample.beforeObservations) {
    if (obs.truth !== "true") continue;
    if (OVERLAY_PREDICATES.has(obs.predicate) || obs.predicate.endsWith("overlay_active")) return true;
    if (obs.predicate === "view_state" && obs.args[0]?.kind === "literal" && typeof obs.args[0].value === "string" && OVERLAY_VIEW_STATES.has(obs.args[0].value)) return true;
    if (obs.predicate === "view_context" && obs.args[0]?.kind === "literal" && (obs.args[0].value === "dialog" || obs.args[0].value === "overlay" || obs.args[0].value === "modal")) {
      const val = obs.args[1]?.kind === "literal" && typeof obs.args[1].value === "string" ? obs.args[1].value.trim().toLowerCase() : "";
      if (val.length > 0 && val !== "false" && val !== "none") return true;
    }
    if (obs.predicate === "node_attr" && obs.args[1]?.kind === "literal" && (obs.args[1].value === "kind" || obs.args[1].value === "role")) {
      if (obs.args[2]?.kind === "literal" && typeof obs.args[2].value === "string" && OVERLAY_ROLES.has(obs.args[2].value.trim().toLowerCase())) return true;
    }
  }
  return false;
}

function groupSamples(samples: readonly ObservedTransitionSample[]): SampleGroup[] {
  const groups = new Map<string, SampleGroup>();
  for (const sample of samples) {
    const kind = typeof sample.targetAttributes?.kind === "string" ? sample.targetAttributes.kind.trim().toLowerCase() : "none";
    const groupKey = `${sample.action}\u0000${kind}\u0000${extractGroupConcepts(sample)}\u0000overlay:${detectOverlayActiveFromObs(sample) ? "1" : "0"}`;
    const existing = groups.get(groupKey);
    if (existing !== undefined) existing.samples.push(sample);
    else groups.set(groupKey, { groupKey, action: sample.action, samples: [sample] });
  }
  return [...groups.values()];
}

function countDistinctContexts(supportIds: readonly string[], fallbackCount: number): number {
  const hashes = new Set<string>();
  for (const id of supportIds) {
    const match = /^l25s_([0-9a-f]{8})_/u.exec(id);
    if (match?.[1] !== undefined) hashes.add(match[1]);
  }
  return Math.max(fallbackCount, hashes.size);
}

function buildExistingWorkspacePack(rules: readonly ConnectionRule[], excludeId: string, env: Environment): KnowledgePack[] {
  const compatible = rules.filter(
    (rule): rule is TransitionRule =>
      rule.kind === "transition" && rule.layer === "l2_5_workspace" && rule.id !== excludeId && rule.enabled !== false &&
      Object.hasOwn(env.actions, rule.do.action) &&
      rule.when.every((c) => c.atom.predicate !== "node_attr" || (c.atom.args[1]?.kind === "literal" && typeof c.atom.args[1].value === "string" && Object.hasOwn(env.attributes, c.atom.args[1].value)))
  );
  if (compatible.length === 0) return [];
  const payload: KnowledgePackDigestInput = {
    schemaVersion: "1.0.0", id: `l25.existing.${env.id}`, version: "0.0.1",
    name: "Existing L2.5 Workspace Transition Rules", layer: "l2_5_workspace",
    environmentId: env.id, facts: [], lexicon: [], rules: compatible
  };
  return [{ ...payload, digest: computeKnowledgePackDigest(payload) }];
}

function compileGuidedDemoStep(step: GuidedDemoStepInput, ctx: DemoCompileContext): DistillContrastiveDemoResult {
  const clientRefs = new Set<string>();
  const rawBefore = environmentViewWithoutSecrets(step.beforeView);
  const rawAfter = environmentViewWithoutSecrets(step.afterView);
  collectClientRefs(rawBefore, clientRefs);
  collectClientRefs(rawAfter, clientRefs);
  const contextKey = deriveContextKey(rawBefore.context ?? {}, ctx.environment.id);
  const contextHash = createHash("sha256").update(contextKey).digest("hex").slice(0, 8);
  const groundText: Parameters<typeof compileContrastiveDemoRule>[0]["groundText"] =
    ctx.kb.lexicon.length > 0 ? (g) => groundAttributeText({ ...g, lexicon: ctx.kb.lexicon }) : undefined;
  const nowMs = step.nowMs ?? ctx.fallbackNowMs;
  const compileResult = compileContrastiveDemoRule({
    environment: ctx.environment, beforeView: sanitizeDemoViewContext(rawBefore, ctx.secrets),
    chosenAction: step.chosenAction, afterView: sanitizeDemoViewContext(rawAfter, ctx.secrets),
    ...(step.proofTree !== undefined ? { contrastiveProofTree: step.proofTree } : {}),
    contextKey, layer: "l2_5_workspace", source: step.source ?? "default_host.l25_teacher_demo",
    lexicon: ctx.kb.lexicon, ...(groundText !== undefined ? { groundText } : {}),
    ...(step.ruleId !== undefined ? { ruleId: step.ruleId } : {}), ...(step.name !== undefined ? { name: step.name } : {}),
    ...(step.description !== undefined ? { description: step.description } : {}),
    ...(step.minSafety !== undefined ? { minSafety: step.minSafety } : {}), ...(nowMs !== undefined ? { nowMs } : {})
  });
  if (!compileResult.ok || compileResult.rule === undefined) return { ok: false, persisted: false, deduplicated: false, compileResult, reasons: compileResult.reasons };
  const compiled = compileResult.rule;
  if (ruleHasSecretOrRefLeak(compiled, ctx.environment, ctx.secrets, clientRefs)) return { ok: false, persisted: false, deduplicated: false, compileResult, reasons: ["l25_demo_rejected_secret_or_ref"] };
  const privacy = detectRulePrivacyViolations(compiled);
  if (privacy !== undefined) return { ok: false, persisted: false, deduplicated: false, compileResult, reasons: privacy.reasons };
  const sig = demoRuleSignature(compiled);
  const ruleDigest = createHash("sha256").update(sig).digest("hex").slice(0, 12);
  const sampleId = `l25s_${contextHash}_${ruleDigest}`;
  const priorRaw = ctx.existingById.get(compiled.id) ?? ctx.existingRules.find((r) => r.kind === "transition" && r.layer === "l2_5_workspace" && demoRuleSignature(r) === sig);
  if (priorRaw?.evidenceGrade === "refuted") return { ok: false, persisted: false, deduplicated: true, compileResult, reasons: ["l25_demo_rule_refuted"] };
  if (priorRaw !== undefined && priorRaw.layer !== "l2_5_workspace") return { ok: false, persisted: false, deduplicated: true, compileResult, reasons: ["l25_demo_id_conflicts_with_higher_layer"] };
  const prior = priorRaw?.kind === "transition" && priorRaw.do.action === compiled.do.action ? priorRaw : undefined;
  const mergedSupportIds = [...new Set([...(prior?.provenance.supportIds ?? []), sampleId])].sort(compareCodeUnits);
  const distinctContextCount = countDistinctContexts(mergedSupportIds, Math.max(1, prior?.provenance.distinctContextCount ?? 0));
  const evidenceGrade = prior !== undefined && getEvidenceGradeRank(prior.evidenceGrade) > getEvidenceGradeRank(compiled.evidenceGrade) ? prior.evidenceGrade : compiled.evidenceGrade;
  const safety = prior !== undefined && SAFETY_RANK[prior.safety] >= SAFETY_RANK[compiled.safety] ? prior.safety : compiled.safety;
  const rule: TransitionRule = {
    ...compiled, id: prior?.id ?? compiled.id, evidenceGrade, safety,
    provenance: {
      ...compiled.provenance, supportIds: mergedSupportIds, supportCount: mergedSupportIds.length,
      distinctContextCount, recencyMs: Math.max(prior?.provenance.recencyMs ?? 0, compiled.provenance.recencyMs)
    }
  };
  return { ok: true, persisted: false, deduplicated: prior !== undefined, rule, compileResult, reasons: compileResult.reasons };
}

/**
 * Compiles one verified teacher-guided or human-guided step via `compileContrastiveDemoRule`,
 * enforces fail-closed secret/ref/PII scrubbing and `lasting` safety preservation, deduplicates
 * against existing L2.5 workspace rules, and persists when `activeDb` has a writable WAL.
 */
export async function distillContrastiveDemoToL25(input: DistillContrastiveDemoInput): Promise<DistillContrastiveDemoResult> {
  const secrets = new Set<string>(input.secretInputNames);
  const existingRules: ConnectionRule[] = [];
  let store: ReturnType<LayeredModelDatabase["getNativeStore"]> | undefined;
  try {
    if (input.activeDb !== undefined && hasWritableL25Workspace(await input.activeDb.getStats())) {
      const candidateStore = input.activeDb.getNativeStore();
      if (typeof candidateStore.upsertRule === "function") {
        store = candidateStore;
        existingRules.push(...store.getAllRules(true).map(decodeRuleFromFxkm));
      }
    }
  } catch (error) {
    emitFallback(input, `l25_learning_failed: ${error instanceof Error ? error.message : String(error)}`);
  }
  const existingById = new Map<string, ConnectionRule>(existingRules.map((rule) => [rule.id, rule]));
  const result = compileGuidedDemoStep(input, { environment: input.environment, kb: input.kb, secrets, existingRules, existingById, fallbackNowMs: input.nowMs });
  if (!result.ok || result.rule === undefined) {
    emitFallback(input, `l25_demo_skipped: ${result.reasons[0] ?? "rejected"}`);
    return result;
  }
  if (store === undefined) return result;
  try {
    store.upsertRule(encodeRuleForFxkm(result.rule));
    input.onLearned?.();
    const promoted = getEvidenceGradeRank(result.rule.evidenceGrade) > getEvidenceGradeRank("hypothesis") ? 1 : 0;
    emitLearned(input, [result.rule.id], promoted);
    return { ...result, persisted: true };
  } catch (error) {
    const reason = `l25_learning_failed: ${error instanceof Error ? error.message : String(error)}`;
    emitFallback(input, reason);
    return { ...result, ok: false, persisted: false, reasons: [...result.reasons, reason] };
  }
}

/**
 * Runs offline sleep-phase consolidation over workspace rules to deduplicate exact IDs,
 * prune contradicted/unreliable rules, privacy-scrub, and graduate verified multi-context
 * L2.5 rules upward to L2 with zero-regression rollback. Never promotes to L1 unless opted in.
 */
export function consolidateWorkspaceLearnedRules(
  rules: readonly ConnectionRule[],
  options: WorkspaceConsolidationOptions = {}
): SleepConsolidationReport {
  const byId = new Map<string, ConnectionRule>();
  for (const rule of rules) {
    const prior = byId.get(rule.id);
    const ruleTs = rule.provenance.updatedAtMs ?? rule.provenance.recencyMs;
    const priorTs = prior !== undefined ? (prior.provenance.updatedAtMs ?? prior.provenance.recencyMs) : -Infinity;
    if (prior === undefined || ruleTs >= priorTs) byId.set(rule.id, rule);
  }
  return consolidateRulesOffline({ ...options, rules: [...byId.values()], allowL1GlobalPromotion: options.allowL1GlobalPromotion === true });
}

async function runL25Learning(input: LearnToL25FromRecordingsInput, options: { readonly exploratory: boolean }): Promise<void> {
  const guidedSteps = !options.exploratory ? (input.guidedSteps ?? []) : [];
  if (input.activeDb === undefined || (input.recordings.length === 0 && guidedSteps.length === 0)) return;
  try {
    if (!hasWritableL25Workspace(await input.activeDb.getStats())) return;
    const store = input.activeDb.getNativeStore();
    if (typeof store.upsertRule !== "function") return;
    const secrets = new Set<string>(input.secretInputNames);
    const clientRefs = new Set<string>();
    const existingRules = store.getAllRules(true).map(decodeRuleFromFxkm);
    const existingById = new Map<string, ConnectionRule>(existingRules.map((rule) => [rule.id, rule]));
    const sampleEntries = buildSafeSamples(input, existingById, secrets, clientRefs, options.exploratory);
    const persistedRuleIds: string[] = [];
    const specializedRuleIds = new Set<string>();
    let rulesPromoted = 0;

    for (const step of guidedSteps) {
      const distilled = compileGuidedDemoStep(step, { environment: input.environment, kb: input.kb, secrets, existingRules, existingById, fallbackNowMs: input.nowMs });
      if (!distilled.ok || distilled.rule === undefined) {
        emitFallback(input, `l25_demo_skipped: ${distilled.reasons[0] ?? "rejected"}`);
        continue;
      }
      store.upsertRule(encodeRuleForFxkm(distilled.rule));
      upsertLocalRule(existingRules, existingById, distilled.rule);
      persistedRuleIds.push(distilled.rule.id);
      if (getEvidenceGradeRank(distilled.rule.evidenceGrade) > getEvidenceGradeRank("hypothesis")) rulesPromoted += 1;
    }
    if (sampleEntries.length === 0 && persistedRuleIds.length === 0) return;
    const source = options.exploratory ? "default_host.l25_exploratory" : "default_host.l25_learning";

    // Specialize mutable L2.5 overlay rules from real logical counterexamples (never mutate L1/L2).
    const counterexamplesByRuleId = new Map<string, SafeSampleEntry[]>();
    for (const entry of sampleEntries) {
      if (entry.classification !== "logical_counterexample" || entry.winningRuleId === undefined) continue;
      const bucket = counterexamplesByRuleId.get(entry.winningRuleId);
      if (bucket !== undefined) bucket.push(entry);
      else counterexamplesByRuleId.set(entry.winningRuleId, [entry]);
    }
    for (const [ruleId, cexEntries] of counterexamplesByRuleId) {
      const prior = existingById.get(ruleId);
      if (prior === undefined || prior.kind !== "transition" || prior.layer !== "l2_5_workspace" || prior.evidenceGrade === "refuted") continue;
      const positiveSamples = sampleEntries
        .filter((e) => e.classification === "positive" && (e.winningRuleId === ruleId || prior.provenance.supportIds.includes(e.sample.sampleId) || e.sample.action === prior.do.action))
        .map((e) => e.sample);
      let currentRule: TransitionRule = prior;
      let updatedRule: TransitionRule | undefined;
      for (const cexEntry of cexEntries) {
        const specNowMs = input.nowMs ?? cexEntry.sample.observedAtMs;
        const specialized = specializeRuleFromCounterexample({
          rule: currentRule, positiveSamples, counterexample: cexEntry.sample,
          environment: input.environment, ...(specNowMs !== undefined ? { nowMs: specNowMs } : {})
        });
        if (!specialized.ok) {
          emitFallback(input, `l25_specialization_skipped: ${specialized.reasons[0] ?? ruleId}`);
          continue;
        }
        const promotion = evaluateAndPromoteRule({
          candidate: specialized.rule, basePacks: buildExistingWorkspacePack(existingRules, specialized.rule.id, input.environment),
          environment: input.environment, verificationRecordings: [{ recordingId: `${input.flowId}:spec:${ruleId}`, samples: [...positiveSamples, cexEntry.sample] }],
          ...(input.nowMs !== undefined ? { nowMs: input.nowMs } : {})
        });
        if (!promotion.accepted || promotion.promotedRule === undefined) {
          emitFallback(input, `l25_specialization_rejected: ${promotion.reasons[0] ?? ruleId}`);
          continue;
        }
        if (ruleHasSecretOrRefLeak(promotion.promotedRule, input.environment, secrets, clientRefs)) continue;
        if (options.exploratory && promotion.promotedRule.safety === "lasting") continue;
        currentRule = promotion.promotedRule;
        updatedRule = promotion.promotedRule;
      }
      if (updatedRule !== undefined) {
        store.upsertRule(encodeRuleForFxkm(updatedRule));
        upsertLocalRule(existingRules, existingById, updatedRule);
        specializedRuleIds.add(updatedRule.id);
        persistedRuleIds.push(updatedRule.id);
        if (getEvidenceGradeRank(updatedRule.evidenceGrade) > getEvidenceGradeRank("hypothesis")) rulesPromoted += 1;
      }
    }

    const inductionSamples = sampleEntries.filter((e) => e.classification === "positive" || e.classification === "environment_fault").map((e) => e.sample);
    for (const group of groupSamples(inductionSamples)) {
      const groupDigest = createHash("sha256").update(group.groupKey).digest("hex");
      const ruleId = `l25.learned.${sanitizeSegment(input.environment.id)}.${sanitizeSegment(group.action)}.${groupDigest.slice(0, 12)}`;
      if (specializedRuleIds.has(ruleId)) continue;
      const prior = existingById.get(ruleId);
      if (prior?.evidenceGrade === "refuted") continue;
      const induced = induceTransitionRuleFromSamples({
        ruleId, samples: group.samples, environment: input.environment, layer: "l2_5_workspace",
        source, ...(input.nowMs !== undefined ? { nowMs: input.nowMs } : {})
      });
      if (!induced.ok || induced.rule === undefined || induced.rule.when.length === 0) continue;
      const priorIsMatch = prior?.kind === "transition" && prior.layer === "l2_5_workspace" && prior.do.action === group.action;
      const mergedSupportIds = [...new Set([...(priorIsMatch ? prior.provenance.supportIds : []), ...induced.rule.provenance.supportIds])].sort(compareCodeUnits);
      const mergedContexts = countDistinctContexts(mergedSupportIds, Math.max(induced.rule.provenance.distinctContextCount, priorIsMatch ? prior.provenance.distinctContextCount : 0));
      const candidate: TransitionRule = {
        ...induced.rule,
        provenance: { ...induced.rule.provenance, supportIds: mergedSupportIds, supportCount: mergedSupportIds.length, distinctContextCount: mergedContexts }
      };
      const promotion = evaluateAndPromoteRule({
        candidate, basePacks: buildExistingWorkspacePack(existingRules, ruleId, input.environment),
        environment: input.environment, verificationRecordings: [{ recordingId: `${input.flowId}:${group.action}`, samples: group.samples }],
        ...(input.nowMs !== undefined ? { nowMs: input.nowMs } : {})
      });
      if (!promotion.accepted || promotion.promotedRule === undefined) continue;
      if (ruleHasSecretOrRefLeak(promotion.promotedRule, input.environment, secrets, clientRefs)) continue;
      const ruleToPersist: TransitionRule =
        options.exploratory && mergedContexts < CONTEXT_QUORUM_FOR_PROMOTION ? { ...promotion.promotedRule, evidenceGrade: "hypothesis" } : promotion.promotedRule;
      if (options.exploratory && ruleToPersist.safety === "lasting") continue;
      store.upsertRule(encodeRuleForFxkm(ruleToPersist));
      persistedRuleIds.push(ruleToPersist.id);
      if (getEvidenceGradeRank(ruleToPersist.evidenceGrade) > getEvidenceGradeRank("hypothesis")) rulesPromoted += 1;
    }

    if (persistedRuleIds.length > 0) {
      input.onLearned?.();
      emitLearned(input, persistedRuleIds, rulesPromoted);
    }
  } catch (error) {
    emitFallback(input, `l25_learning_failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** Safely induces, verifies, and persists L2.5 rules from a verified trace when `activeDb` exposes a writable WAL. */
export async function learnToL25FromRecordings(input: LearnToL25FromRecordingsInput): Promise<void> {
  await runL25Learning(input, { exploratory: false });
}

/** Creates an `onExploratoryProgress` handler that safely induces non-lasting L2.5 rules held at `hypothesis` grade until 2 contexts. */
export function createExploratoryProgressHandler(
  input: LearnExploratoryProgressInput
): (sample: ExploratoryProgressSample) => Promise<void> {
  return async (sample: ExploratoryProgressSample): Promise<void> => {
    const resolvedNowMs = typeof input.nowMs === "function" ? input.nowMs() : input.nowMs;
    await runL25Learning({
      activeDb: input.activeDb, environment: input.environment, kb: input.kb, recordings: [sample],
      flowId: input.flowId, goalId: input.goalId, secretInputNames: input.secretInputNames,
      ...(input.inputBindings !== undefined ? { inputBindings: input.inputBindings } : {}),
      onLog: input.onLog, onLearned: input.onLearned, ...(resolvedNowMs !== undefined ? { nowMs: resolvedNowMs } : {})
    }, { exploratory: true });
  };
}
