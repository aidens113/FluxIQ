import { createHash } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import type { ConnectionRule, KnowledgePack, KnowledgePackDigestInput, TransitionRule } from "@fluxiq/contracts/connections";
import { computeKnowledgePackDigest } from "@fluxiq/contracts/connections";
import type { JsonValue } from "@fluxiq/contracts/core";
import { environmentActionNodeParams, environmentViewWithoutSecrets, isAttributeExposedToReasoner, isEnvironmentNodeAttributeShown, type Environment, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { compareCodeUnits, evaluateAndPromoteRule, getEvidenceGradeRank, groundAttributeText, induceTransitionRuleFromSamples, ingestEnvironmentView, isSecretAttributeName, type CompiledKnowledgeBase, type ObservedTransitionSample, type SymbolicFluxNodeTraceRecording } from "../../../../../runtime/connections/index.ts";
import { decodeRuleFromFxkm, encodeRuleForFxkm, resolveWorkspaceDirPath, type LayeredModelDatabase, type LayeredModelStats } from "../../../../persistence/automation/connections/model-db/index.ts";
import type { FluxNodeSymbolicEngineLog } from "./default-host.ts";

/** Inputs for inducing, verifying, and persisting L2.5 rules from a verified recording. */
export type LearnToL25FromRecordingsInput = {
  readonly activeDb: LayeredModelDatabase | undefined;
  readonly environment: Environment;
  readonly kb: CompiledKnowledgeBase;
  readonly recordings: readonly SymbolicFluxNodeTraceRecording[];
  readonly flowId: string;
  readonly goalId: string | undefined;
  readonly secretInputNames: readonly string[];
  readonly onLog: (entry: FluxNodeSymbolicEngineLog) => void;
  readonly onLearned?: (() => void) | undefined;
  readonly nowMs?: number | undefined;
};
type SampleGroup = { readonly groupKey: string; readonly action: string; readonly samples: ObservedTransitionSample[] };
const sanitizeSegment = (raw: string): string => raw.toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/^_+|_+$/g, "") || "item";
const isPrimitive = (value: JsonValue | undefined): value is string | number | boolean | null => value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean";
const isSafeAttrKey = (env: Environment, secrets: ReadonlySet<string>, key: string): boolean => {
  if (secrets.has(key) || isSecretAttributeName(key)) return false;
  const decl = env.attributes[key];
  return decl !== undefined && isAttributeExposedToReasoner(decl) && isEnvironmentNodeAttributeShown(decl);
};
const filterSafeObs = (env: Environment, secrets: ReadonlySet<string>, obs: readonly ObservedTransitionSample["beforeObservations"][number][]) =>
  obs.filter((o) => {
    if (o.predicate !== "node_attr" && o.predicate !== "attr_changed") return true;
    const attrArg = o.args[1];
    return attrArg?.kind === "literal" && typeof attrArg.value === "string" && isSafeAttrKey(env, secrets, attrArg.value);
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
  env: Environment,
  secrets: ReadonlySet<string>,
  raw: Readonly<Record<string, JsonValue>> | undefined
): Readonly<Record<string, JsonValue>> | undefined {
  if (raw === undefined) return undefined;
  const out: Record<string, JsonValue> = {};
  for (const key of Object.keys(raw).sort(compareCodeUnits)) {
    const value = raw[key];
    if (isSafeAttrKey(env, secrets, key) && isPrimitive(value)) out[key] = value;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function filterSafeParams(
  env: Environment,
  actionName: string,
  secrets: ReadonlySet<string>,
  clientRefs: ReadonlySet<string>,
  raw: Readonly<Record<string, JsonValue>>
): Readonly<Record<string, JsonValue>> | undefined {
  const actionDef = Object.hasOwn(env.actions, actionName) ? env.actions[actionName] : undefined;
  const nodeParamKeys = new Set<string>(actionDef !== undefined ? environmentActionNodeParams(actionDef) : []);
  const out: Record<string, JsonValue> = {};
  for (const key of Object.keys(raw).sort(compareCodeUnits)) {
    const value = raw[key];
    if (secrets.has(key) || isSecretAttributeName(key) || nodeParamKeys.has(key)) continue;
    if (!isPrimitive(value) || (typeof value === "string" && clientRefs.has(value))) continue;
    out[key] = value;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function ruleHasSecretOrRefLeak(
  rule: TransitionRule,
  env: Environment,
  secrets: ReadonlySet<string>,
  clientRefs: ReadonlySet<string>
): boolean {
  for (const [key, term] of Object.entries(rule.do.params ?? {})) {
    if (secrets.has(key) || isSecretAttributeName(key)) return true;
    if (term.kind === "literal" && typeof term.value === "string" && clientRefs.has(term.value)) return true;
  }
  for (const clause of rule.when) {
    if (clause.atom.predicate !== "node_attr") continue;
    const attrArg = clause.atom.args[1];
    if (attrArg?.kind !== "literal" || typeof attrArg.value !== "string" || !isSafeAttrKey(env, secrets, attrArg.value)) return true;
  }
  for (const exp of rule.expect) {
    if (exp.kind === "attr_changed" && (secrets.has(exp.attribute) || isSecretAttributeName(exp.attribute))) return true;
    if (exp.kind === "fact" && exp.atom.predicate === "node_attr") {
      const attrArg = exp.atom.args[1];
      if (attrArg?.kind === "literal" && typeof attrArg.value === "string" && (secrets.has(attrArg.value) || isSecretAttributeName(attrArg.value))) return true;
    }
  }
  return false;
}

function buildSafeSamples(input: LearnToL25FromRecordingsInput, secrets: ReadonlySet<string>, clientRefs: Set<string>): ObservedTransitionSample[] {
  const groundText: Parameters<typeof ingestEnvironmentView>[0]["groundText"] =
    input.kb.lexicon.length > 0 ? (g) => groundAttributeText({ ...g, lexicon: input.kb.lexicon }) : undefined;
  const samples: ObservedTransitionSample[] = [];
  for (const rec of input.recordings) {
    if (!rec.dispatchResult.ok || !Object.hasOwn(input.environment.actions, rec.action.action)) continue;
    const beforeView = environmentViewWithoutSecrets(rec.beforeView);
    const afterView = environmentViewWithoutSecrets(rec.afterView);
    collectClientRefs(beforeView, clientRefs);
    collectClientRefs(afterView, clientRefs);
    const beforeWm = ingestEnvironmentView({ environment: input.environment, view: beforeView, lexicon: input.kb.lexicon, ...(groundText !== undefined ? { groundText } : {}), viewSequence: rec.stepIndex, observedAtMs: rec.recordedAtMs });
    const afterWm = ingestEnvironmentView({ environment: input.environment, view: afterView, previous: beforeWm, lexicon: input.kb.lexicon, ...(groundText !== undefined ? { groundText } : {}), viewSequence: rec.stepIndex + 1, observedAtMs: rec.recordedAtMs, ...(rec.dispatchResult.data !== undefined ? { dataReturned: rec.dispatchResult.data } : {}) });
    const targetNodeId = rec.action.targetNodeId !== undefined && beforeWm.nodes.has(rec.action.targetNodeId) ? rec.action.targetNodeId : undefined;
    const safeTargetAttrs = filterExposedAttributes(input.environment, secrets, (targetNodeId !== undefined ? beforeWm.nodes.get(targetNodeId)?.attributes : undefined) ?? rec.action.targetNodeAttributes);
    const safeParams = filterSafeParams(input.environment, rec.action.action, secrets, clientRefs, rec.action.params);
    const contextKey = beforeWm.context.screen ?? input.environment.id;
    const contextDigest = createHash("sha256").update(contextKey).digest("hex");
    const sampleDigest = createHash("sha256").update(JSON.stringify([input.environment.id, rec.beforeStateSignature, rec.afterStateSignature, rec.action.action, safeTargetAttrs ?? {}])).digest("hex");
    const rawDiff = afterWm.diffFromPrevious ?? rec.diff;
    const safeDiff = { ...rawDiff, attrsChanged: rawDiff.attrsChanged.filter((change) => isSafeAttrKey(input.environment, secrets, change.attribute)) };
    samples.push({
      sampleId: `l25s_${contextDigest.slice(0, 8)}_${sampleDigest.slice(0, 12)}`, contextKey,
      beforeObservations: filterSafeObs(input.environment, secrets, beforeWm.observations), action: rec.action.action,
      ...(targetNodeId !== undefined ? { targetNodeId } : {}), ...(safeTargetAttrs !== undefined ? { targetAttributes: safeTargetAttrs } : {}),
      ...(safeParams !== undefined ? { params: safeParams } : {}), afterObservations: filterSafeObs(input.environment, secrets, afterWm.observations),
      stateDiff: safeDiff, outcome: "matched", observedAtMs: rec.recordedAtMs
    });
  }
  return samples;
}

function groupSamples(samples: readonly ObservedTransitionSample[]): SampleGroup[] {
  const groups = new Map<string, SampleGroup>();
  for (const sample of samples) {
    const role = typeof sample.targetAttributes?.role === "string" ? sample.targetAttributes.role : "none";
    const label = typeof sample.targetAttributes?.label === "string" ? sample.targetAttributes.label.trim().toLowerCase() : "";
    const groupKey = `${sample.action}\u0000${role}\u0000${label}`;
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
  const payload: KnowledgePackDigestInput = { schemaVersion: "1.0.0", id: `l25.existing.${env.id}`, version: "0.0.1", name: "Existing L2.5 Workspace Transition Rules", layer: "l2_5_workspace", environmentId: env.id, facts: [], lexicon: [], rules: compatible };
  return [{ ...payload, digest: computeKnowledgePackDigest(payload) }];
}

/**
 * Safely induces, statically verifies, replay-checks, and persists L2.5 transition rules
 * from a verified explored trace when `activeDb` exposes a writable L2.5 workspace WAL.
 * Fails open with structured logging on read-only DBs or write errors so verified runs never fail.
 */
export async function learnToL25FromRecordings(input: LearnToL25FromRecordingsInput): Promise<void> {
  if (input.activeDb === undefined || input.recordings.length === 0) return;
  try {
    if (!hasWritableL25Workspace(await input.activeDb.getStats())) return;
    const store = input.activeDb.getNativeStore();
    if (typeof store.upsertRule !== "function") return;
    const secrets = new Set<string>(input.secretInputNames);
    const clientRefs = new Set<string>();
    const samples = buildSafeSamples(input, secrets, clientRefs);
    if (samples.length === 0) return;

    const existingRules = store.getAllRules(true).map(decodeRuleFromFxkm);
    const existingById = new Map<string, ConnectionRule>(existingRules.map((rule) => [rule.id, rule]));
    const persistedRuleIds: string[] = [];
    let rulesPromoted = 0;

    for (const group of groupSamples(samples)) {
      const groupDigest = createHash("sha256").update(group.groupKey).digest("hex");
      const ruleId = `l25.learned.${sanitizeSegment(input.environment.id)}.${sanitizeSegment(group.action)}.${groupDigest.slice(0, 12)}`;
      const prior = existingById.get(ruleId);
      if (prior?.evidenceGrade === "refuted") continue;
      const induced = induceTransitionRuleFromSamples({
        ruleId, samples: group.samples, environment: input.environment, layer: "l2_5_workspace",
        source: "default_host.l25_learning", ...(input.nowMs !== undefined ? { nowMs: input.nowMs } : {})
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

      store.upsertRule(encodeRuleForFxkm(promotion.promotedRule));
      persistedRuleIds.push(promotion.promotedRule.id);
      if (getEvidenceGradeRank(promotion.promotedRule.evidenceGrade) > getEvidenceGradeRank("hypothesis")) rulesPromoted += 1;
    }

    if (persistedRuleIds.length > 0) {
      input.onLearned?.();
      input.onLog({
        event: "l25_learned", engine: "compiled_flow_verifier", flowId: input.flowId, environmentId: input.environment.id,
        ...(input.goalId !== undefined ? { goalId: input.goalId } : {}),
        rulesLearned: persistedRuleIds.length, rulesPromoted, ruleIds: persistedRuleIds
      });
    }
  } catch (error) {
    input.onLog({
      event: "fallback", engine: "compiled_flow_verifier", flowId: input.flowId, environmentId: input.environment.id,
      ...(input.goalId !== undefined ? { goalId: input.goalId } : {}),
      reason: `l25_learning_failed: ${error instanceof Error ? error.message : String(error)}`
    });
  }
}
