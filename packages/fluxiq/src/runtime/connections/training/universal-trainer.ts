import {
  computeKnowledgePackDigest,
  serializeCanonicalJson,
  type ActionSafetyLevel,
  type ConceptLexiconEntry,
  type ConditionClause,
  type ConnectionRule,
  type FactTerm,
  type KnowledgeFact,
  type KnowledgeLayer,
  type KnowledgePack,
  type TransitionExpectation,
  type TransitionRule
} from "@fluxiq/contracts/connections";
import type { JsonValue } from "@fluxiq/contracts/core";
import {
  environmentNodeKeyDigest,
  isAttributeExposedToReasoner
} from "@fluxiq/contracts/environment-nodes";
import type { Environment, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { automationStudioSecretNamedKey } from "../../loop-limits/index.ts";
import { analyzeText, groundAttributeText } from "../grounding/index.ts";
import {
  compareCodeUnits,
  getEvidenceGradeRank,
  getLayerRank,
  isSecretAttributeName,
  normalizeConditionClauses,
  normalizeTransitionActionSignature,
  normalizeTransitionExpectationsSignature
} from "../knowledge-base/index.ts";
import { ingestEnvironmentView, type WorkingMemoryState } from "../working-memory/index.ts";
import {
  ABSTRACT_AFFORDANCES,
  AFFORDANCE_ARCHETYPE_MAP,
  ENVIRONMENT_ARCHETYPES,
  lowerAffordanceTemplatesToEnvironment,
  type EnvironmentArchetype,
  type EnvironmentLoweringSpec
} from "./affordance-calculus.ts";
import {
  filterRulesByObservabilityGate,
  type ObservabilityGapReport
} from "./observability-gate.ts";

/** One offline transition step `(beforeView, action, afterView)` supplied to the universal trainer. */
export interface EnvironmentTrainingStep {
  readonly stepId?: string;
  readonly episodeId?: string;
  readonly contextKey?: string;
  readonly beforeView: EnvironmentView;
  readonly action: string;
  readonly targetRef?: string;
  readonly params?: Readonly<Record<string, JsonValue>>;
  readonly afterView: EnvironmentView;
  readonly dataReturned?: JsonValue;
  readonly outcome?: "matched" | "unexpected" | "transport_error";
  readonly errorKind?: string;
  readonly observedAtMs?: number;
}

/** One offline episode grouping related sequential training steps. */
export interface EnvironmentTrainingEpisode {
  readonly episodeId: string;
  readonly contextKey?: string;
  readonly taskLabel?: string;
  readonly steps: readonly EnvironmentTrainingStep[];
}

/** Deterministic frequency and support thresholds for zero-LLM trace mining. */
export interface EnvironmentTrainingThresholds {
  readonly minSupport?: number;
  readonly minDistinctContexts?: number;
  readonly minConceptSupport?: number;
  readonly minTransitionConfidence?: number;
}

/** Input contract describing how to train an L2 knowledge pack for any `Environment`. */
export interface EnvironmentTrainingAdapter {
  readonly environment: Environment;
  readonly packId?: string;
  readonly packVersion?: string;
  readonly packName?: string;
  readonly packDescription?: string;
  readonly layer?: KnowledgeLayer;
  readonly license?: string;
  readonly lowering?: EnvironmentLoweringSpec;
  readonly staticRules?: readonly ConnectionRule[];
  readonly staticFacts?: readonly KnowledgeFact[];
  readonly lexiconSeeds?: readonly ConceptLexiconEntry[];
  readonly conceptSeeds?: readonly string[];
  readonly traces?: readonly EnvironmentTrainingStep[];
  readonly episodes?: readonly EnvironmentTrainingEpisode[];
  readonly thresholds?: EnvironmentTrainingThresholds;
  readonly sourceId?: string;
  readonly nowMs?: number;
}

/** Quantitative telemetry emitted alongside a trained L2 pack. */
export interface TrainedEnvironmentStats {
  readonly loweredCandidateCount: number;
  readonly staticCandidateCount: number;
  readonly minedCandidateCount: number;
  readonly totalCandidateCount: number;
  readonly acceptedRuleCount: number;
  readonly rejectedRuleCount: number;
  readonly deduplicatedRuleCount: number;
  readonly traceStepsSeen: number;
  readonly positiveStepsUsed: number;
  readonly faultStepsSkipped: number;
  readonly unexpectedStepsSkipped: number;
  readonly lexiconSeedCount: number;
  readonly minedLexiconCount: number;
  readonly conceptCount: number;
  readonly factCount: number;
}

/** Deterministic L2 training output ready for `.fxkm` binary encoding and KB compilation. */
export interface TrainedEnvironmentPack {
  readonly environmentId: string;
  readonly packId: string;
  readonly packVersion: string;
  readonly layer: KnowledgeLayer;
  readonly rules: readonly ConnectionRule[];
  readonly lexiconEntries: readonly ConceptLexiconEntry[];
  readonly concepts: readonly string[];
  readonly facts: readonly KnowledgeFact[];
  readonly observabilityReport: ObservabilityGapReport;
  readonly stats: TrainedEnvironmentStats;
  readonly pack: KnowledgePack;
}

const DEFAULT_MIN_SUPPORT = 2;
const DEFAULT_MIN_DISTINCT_CONTEXTS = 1;
const DEFAULT_MIN_CONCEPT_SUPPORT = 2;
const DEFAULT_MIN_TRANSITION_CONFIDENCE = 0.6;
const MAX_MINED_PHRASE_TOKENS = 4;
const DIGEST_PREFIX_LENGTH = 10;
const WEIGHT_PRECISION_FACTOR = 10_000;
const DISCRIMINATOR_ATTRIBUTES = ["role", "kind", "type", "widget"] as const;
const TEXT_CONCEPT_ATTRIBUTES = ["label", "title", "name", "text"] as const;
const FAULT_ERROR_KINDS = new Set<string>([
  "timeout", "lost_answer", "view_unsettled", "network_error", "disconnected", "transport_error"
]);
const TARGET_VAR: FactTerm = Object.freeze({ kind: "variable", name: "$target", valueType: "nodeId" });

type PrimitiveValue = string | number | boolean | null;

type NormalizedTraceRecord = {
  readonly stepId: string;
  readonly contextKey: string;
  readonly action: string;
  readonly hasTarget: boolean;
  readonly matchedArchetypes: readonly EnvironmentArchetype[];
  readonly discriminator: readonly (readonly [string, PrimitiveValue])[];
  readonly discriminatorKey: string;
  readonly effectShapeKey: string;
  readonly contextChanges: ReadonlyMap<string, PrimitiveValue | undefined>;
  readonly targetAttrChanges: ReadonlyMap<string, PrimitiveValue | undefined>;
  readonly targetRemoved: boolean;
  readonly nodesAdded: boolean;
  readonly dataReturned: boolean;
  readonly sharedParams: Readonly<Record<string, PrimitiveValue>>;
  readonly observedAtMs: number;
  readonly targetTextPhrases: readonly string[];
};

function sanitizeSlug(raw: string): string {
  const cleaned = raw.toLowerCase().replace(/[^a-z0-9]+/gu, "_").replace(/^_+|_+$/gu, "");
  return cleaned.length > 0 ? cleaned : "item";
}

function isPrimitive(value: JsonValue | undefined): value is PrimitiveValue {
  return value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean";
}

function isExposedSafeAttribute(environment: Environment, attribute: string): boolean {
  if (isSecretAttributeName(attribute) || automationStudioSecretNamedKey(attribute)) return false;
  const declaration = Object.hasOwn(environment.attributes, attribute) ? environment.attributes[attribute] : undefined;
  return declaration !== undefined && declaration.showToModel !== false && isAttributeExposedToReasoner(declaration);
}

function resolveFailClosedSafety(environment: Environment, actionName: string): ActionSafetyLevel {
  const decl = Object.hasOwn(environment.actions, actionName) ? environment.actions[actionName] : undefined;
  if (decl === undefined || decl.lasting !== undefined || decl.consequences !== undefined) return "lasting";
  return decl.returns === "data" ? "read_only" : "reversible";
}

function resolveNodeIdByRef(wm: WorkingMemoryState, targetRef: string | undefined): string | undefined {
  if (targetRef === undefined) return undefined;
  for (const nodeId of wm.nodes.keys()) {
    if (wm.resolveRef(nodeId) === targetRef) return nodeId;
  }
  return undefined;
}

function matchNodeArchetypes(
  environment: Environment,
  attributes: Readonly<Record<string, JsonValue>>,
  lowering: EnvironmentLoweringSpec | undefined
): EnvironmentArchetype[] {
  if (lowering === undefined) return [];
  const matched: EnvironmentArchetype[] = [];
  for (const archetype of ENVIRONMENT_ARCHETYPES) {
    const spec = lowering.archetypes[archetype];
    if (spec === undefined) continue;
    const hit = spec.matches.some((matcher) => {
      if (!isExposedSafeAttribute(environment, matcher.attribute)) return false;
      const value = attributes[matcher.attribute];
      return matcher.values.some((expected) => value === expected);
    });
    if (hit) matched.push(archetype);
  }
  return matched;
}

function buildActionToAffordanceMap(lowering: EnvironmentLoweringSpec | undefined): Map<string, string> {
  const map = new Map<string, string>();
  if (lowering === undefined) return map;
  for (const affordance of ABSTRACT_AFFORDANCES) {
    const spec = lowering.affordances[affordance];
    if (spec !== undefined && !map.has(spec.action)) map.set(spec.action, affordance);
  }
  return map;
}

function resolveConceptForRecord(
  record: NormalizedTraceRecord,
  lowering: EnvironmentLoweringSpec | undefined,
  fallbackMap: ReadonlyMap<string, string>
): string {
  if (lowering !== undefined && record.matchedArchetypes.length > 0) {
    for (const affordance of ABSTRACT_AFFORDANCES) {
      const spec = lowering.affordances[affordance];
      if (spec === undefined || spec.action !== record.action) continue;
      if (record.matchedArchetypes.includes(AFFORDANCE_ARCHETYPE_MAP[affordance])) return affordance;
    }
  }
  return fallbackMap.get(record.action) ?? `action_${sanitizeSlug(record.action)}`;
}

function flattenSteps(adapter: EnvironmentTrainingAdapter): EnvironmentTrainingStep[] {
  const out: EnvironmentTrainingStep[] = [...(adapter.traces ?? [])];
  for (const episode of adapter.episodes ?? []) {
    for (const step of episode.steps) {
      const contextKey = step.contextKey ?? episode.contextKey;
      out.push({
        ...step,
        episodeId: step.episodeId ?? episode.episodeId,
        ...(contextKey !== undefined ? { contextKey } : {})
      });
    }
  }
  return out;
}

function ingestStepView(
  environment: Environment,
  view: EnvironmentView,
  lexicon: readonly ConceptLexiconEntry[],
  viewSequence: number,
  observedAtMs: number,
  previous?: WorkingMemoryState,
  dataReturned?: JsonValue
): WorkingMemoryState {
  return ingestEnvironmentView({
    environment,
    view,
    ...(previous !== undefined ? { previous } : {}),
    lexicon,
    groundText: (input) =>
      groundAttributeText({
        nodeId: input.nodeId,
        attribute: input.attribute,
        text: input.text,
        lexicon: input.lexicon ?? lexicon,
        stepIndex: input.stepIndex,
        observedAtMs: input.observedAtMs
      }),
    viewSequence,
    observedAtMs,
    ...(dataReturned !== undefined ? { dataReturned } : {})
  });
}

function extractTraceRecords(
  adapter: EnvironmentTrainingAdapter,
  steps: readonly EnvironmentTrainingStep[]
): { readonly positives: readonly NormalizedTraceRecord[]; readonly faultCount: number; readonly unexpectedCount: number } {
  const positives: NormalizedTraceRecord[] = [];
  const lexicon = adapter.lexiconSeeds ?? [];
  let faultCount = 0;
  let unexpectedCount = 0;

  for (let index = 0; index < steps.length; index += 1) {
    const step = steps[index];
    if (step === undefined) continue;
    if (step.outcome === "transport_error" || (step.errorKind !== undefined && FAULT_ERROR_KINDS.has(step.errorKind))) {
      faultCount += 1;
      continue;
    }
    if (step.outcome === "unexpected") {
      unexpectedCount += 1;
      continue;
    }

    const observedAtMs = step.observedAtMs ?? 0;
    const beforeWm = ingestStepView(adapter.environment, step.beforeView, lexicon, 0, observedAtMs);
    const afterWm = ingestStepView(adapter.environment, step.afterView, lexicon, 1, observedAtMs + 1, beforeWm, step.dataReturned);
    const targetNodeId = resolveNodeIdByRef(beforeWm, step.targetRef);
    const targetNode = targetNodeId !== undefined ? beforeWm.nodes.get(targetNodeId) : undefined;
    const discriminator: Array<readonly [string, PrimitiveValue]> = [];
    const targetTextPhrases: string[] = [];
    const matchedArchetypes = targetNode !== undefined
      ? matchNodeArchetypes(adapter.environment, targetNode.attributes, adapter.lowering)
      : [];

    if (targetNode !== undefined) {
      for (const attr of DISCRIMINATOR_ATTRIBUTES) {
        if (!isExposedSafeAttribute(adapter.environment, attr)) continue;
        const val = targetNode.attributes[attr];
        if (isPrimitive(val)) discriminator.push([attr, val]);
      }
      const seenPhrases = new Set<string>();
      for (const attr of TEXT_CONCEPT_ATTRIBUTES) {
        if (!isExposedSafeAttribute(adapter.environment, attr)) continue;
        const raw = targetNode.attributes[attr];
        if (typeof raw !== "string") continue;
        const analyzed = analyzeText(raw);
        if (analyzed.tokens.length >= 1 && analyzed.tokens.length <= MAX_MINED_PHRASE_TOKENS && !seenPhrases.has(analyzed.normalized)) {
          seenPhrases.add(analyzed.normalized);
          targetTextPhrases.push(analyzed.normalized);
        }
      }
    }

    const diff = afterWm.diffFromPrevious;
    const contextChanges = new Map<string, PrimitiveValue | undefined>();
    const targetAttrChanges = new Map<string, PrimitiveValue | undefined>();
    if (diff !== undefined) {
      for (const change of diff.contextChanged) {
        contextChanges.set(change.field, isPrimitive(change.nextValue) ? change.nextValue : undefined);
      }
      if (targetNodeId !== undefined) {
        for (const change of diff.attrsChanged) {
          if (change.nodeId !== targetNodeId || !isExposedSafeAttribute(adapter.environment, change.attribute)) continue;
          targetAttrChanges.set(change.attribute, isPrimitive(change.nextValue) ? change.nextValue : undefined);
        }
      }
    }

    const targetRemoved = targetNodeId !== undefined && diff !== undefined && diff.nodesRemoved.includes(targetNodeId);
    const nodesAdded = diff !== undefined && diff.nodesAdded.length > 0;
    const dataReturned = diff !== undefined && diff.dataReturned !== undefined;
    const effectShapeKey = serializeCanonicalJson({
      ctx: [...contextChanges.keys()].sort(compareCodeUnits),
      attrs: [...targetAttrChanges.keys()].sort(compareCodeUnits),
      removed: targetRemoved,
      added: nodesAdded,
      data: dataReturned
    });

    const sharedParams: Record<string, PrimitiveValue> = {};
    if (step.params !== undefined) {
      for (const key of Object.keys(step.params).sort(compareCodeUnits)) {
        if (targetNodeId !== undefined && key === "target") continue;
        const raw = step.params[key];
        if (isPrimitive(raw)) sharedParams[key] = raw;
      }
    }

    const contextKey = step.contextKey ?? step.episodeId ?? beforeWm.context.screen ?? `${adapter.environment.id}:trace_${String(index)}`;
    positives.push({
      stepId: step.stepId ?? `${contextKey}:step_${String(index)}`,
      contextKey,
      action: step.action,
      hasTarget: targetNodeId !== undefined,
      matchedArchetypes,
      discriminator,
      discriminatorKey: serializeCanonicalJson(discriminator),
      effectShapeKey,
      contextChanges,
      targetAttrChanges,
      targetRemoved,
      nodesAdded,
      dataReturned,
      sharedParams,
      observedAtMs,
      targetTextPhrases
    });
  }

  return { positives, faultCount, unexpectedCount };
}

function commonPrimitiveValue(values: readonly (PrimitiveValue | undefined)[]): PrimitiveValue | undefined {
  if (values.length === 0 || values[0] === undefined) return undefined;
  const firstKey = serializeCanonicalJson(values[0]);
  for (let index = 1; index < values.length; index += 1) {
    const current = values[index];
    if (current === undefined || serializeCanonicalJson(current) !== firstKey) return undefined;
  }
  return values[0];
}

function mineTransitionRulesFromTraces(
  adapter: EnvironmentTrainingAdapter,
  positives: readonly NormalizedTraceRecord[],
  faultCount: number,
  layer: KnowledgeLayer,
  prefix: string,
  source: string,
  nowMs: number
): TransitionRule[] {
  const minSupport = adapter.thresholds?.minSupport ?? DEFAULT_MIN_SUPPORT;
  const minDistinctContexts = adapter.thresholds?.minDistinctContexts ?? DEFAULT_MIN_DISTINCT_CONTEXTS;
  const minConfidence = adapter.thresholds?.minTransitionConfidence ?? DEFAULT_MIN_TRANSITION_CONFIDENCE;
  const bySignature = new Map<string, NormalizedTraceRecord[]>();

  for (const record of positives) {
    const sigKey = serializeCanonicalJson({ action: record.action, hasTarget: record.hasTarget, disc: record.discriminatorKey });
    const group = bySignature.get(sigKey);
    if (group !== undefined) group.push(record);
    else bySignature.set(sigKey, [record]);
  }

  const mined: TransitionRule[] = [];
  for (const sigKey of [...bySignature.keys()].sort(compareCodeUnits)) {
    const records = bySignature.get(sigKey) ?? [];
    if (records.length < minSupport) continue;
    const byEffect = new Map<string, NormalizedTraceRecord[]>();
    for (const record of records) {
      const group = byEffect.get(record.effectShapeKey);
      if (group !== undefined) group.push(record);
      else byEffect.set(record.effectShapeKey, [record]);
    }
    const winner = [...byEffect.entries()].sort(([lk, ll], [rk, rl]) =>
      rl.length !== ll.length ? rl.length - ll.length : compareCodeUnits(lk, rk)
    )[0];
    if (winner === undefined) continue;
    const [effectShapeKey, winnerRecords] = winner;
    const first = winnerRecords[0];
    if (first === undefined) continue;
    const distinctContextCount = new Set(winnerRecords.map((rec) => rec.contextKey)).size;
    if (
      winnerRecords.length < minSupport ||
      distinctContextCount < minDistinctContexts ||
      winnerRecords.length / records.length < minConfidence
    ) {
      continue;
    }

    const when: ConditionClause[] = [];
    if (first.hasTarget) {
      when.push({
        atom: { predicate: "offers_action", args: [TARGET_VAR, { kind: "literal", value: first.action }] },
        expectedTruth: "true"
      });
      for (const [attr, value] of first.discriminator) {
        when.push({
          atom: { predicate: "node_attr", args: [TARGET_VAR, { kind: "literal", value: attr }, { kind: "literal", value }] },
          expectedTruth: "true"
        });
      }
    }

    const params: Record<string, FactTerm> = {};
    for (const key of Object.keys(first.sharedParams).sort(compareCodeUnits)) {
      const common = commonPrimitiveValue(winnerRecords.map((rec) => rec.sharedParams[key]));
      if (common !== undefined) params[key] = { kind: "literal", value: common };
    }

    const expect: TransitionExpectation[] = [];
    for (const field of [...first.contextChanges.keys()].sort(compareCodeUnits)) {
      const common = commonPrimitiveValue(winnerRecords.map((rec) => rec.contextChanges.get(field)));
      expect.push({ kind: "context_changed", field, ...(common !== undefined ? { expectedValue: { kind: "literal", value: common } } : {}) });
    }
    if (first.hasTarget) {
      for (const attribute of [...first.targetAttrChanges.keys()].sort(compareCodeUnits)) {
        const common = commonPrimitiveValue(winnerRecords.map((rec) => rec.targetAttrChanges.get(attribute)));
        expect.push({ kind: "attr_changed", target: TARGET_VAR, attribute, ...(common !== undefined ? { expectedValue: { kind: "literal", value: common } } : {}) });
      }
      if (first.targetRemoved) expect.push({ kind: "node_removed", target: TARGET_VAR });
    }
    if (first.nodesAdded) expect.push({ kind: "node_added", nodeVar: "$added" });
    if (first.dataReturned) expect.push({ kind: "data_returned", valueVar: "$data" });

    const supportIds = [...new Set(winnerRecords.map((rec) => rec.stepId))].sort(compareCodeUnits);
    const recencyMs = winnerRecords.reduce((latest, rec) => Math.max(latest, rec.observedAtMs), nowMs);
    const digest = environmentNodeKeyDigest([sigKey, effectShapeKey]).slice(0, DIGEST_PREFIX_LENGTH);

    mined.push({
      kind: "transition",
      id: `${prefix}.mined.${sanitizeSlug(first.action)}.${digest}`,
      name: `Mined transition for ${first.action}`,
      description: `Support-gated transition mined from ${String(winnerRecords.length)} trace step(s).`,
      layer,
      evidenceGrade: "hypothesis",
      provenance: {
        supportCount: supportIds.length,
        distinctContextCount,
        logicalCounterexampleCount: 0,
        environmentFaultCount: faultCount,
        specificity: when.length,
        recencyMs,
        linguisticMatchStrength: 0,
        supportIds,
        logicalCounterexampleIds: [],
        source: `${source}:trace-miner`,
        updatedAtMs: nowMs
      },
      when,
      do: {
        action: first.action,
        ...(first.hasTarget ? { target: TARGET_VAR } : {}),
        ...(Object.keys(params).length > 0 ? { params } : {})
      },
      expect,
      safety: resolveFailClosedSafety(adapter.environment, first.action),
      enabled: true
    });
  }

  return mined;
}

function mineLexiconEntriesFromTraces(
  adapter: EnvironmentTrainingAdapter,
  positives: readonly NormalizedTraceRecord[],
  layer: KnowledgeLayer,
  prefix: string,
  source: string
): ConceptLexiconEntry[] {
  const minConceptSupport = adapter.thresholds?.minConceptSupport ?? DEFAULT_MIN_CONCEPT_SUPPORT;
  const fallbackMap = buildActionToAffordanceMap(adapter.lowering);
  const existingPairs = new Set<string>();
  for (const entry of adapter.lexiconSeeds ?? []) {
    for (const form of [...entry.surfaceForms, ...(entry.synonyms ?? [])]) {
      existingPairs.add(`${entry.concept}::${analyzeText(form).normalized}`);
    }
  }

  const actionTotals = new Map<string, number>();
  const phraseCounts = new Map<string, { concept: string; phrase: string; count: number; action: string }>();
  for (const record of positives) {
    actionTotals.set(record.action, (actionTotals.get(record.action) ?? 0) + 1);
    const concept = resolveConceptForRecord(record, adapter.lowering, fallbackMap);
    for (const phrase of record.targetTextPhrases) {
      const pairKey = `${concept}::${phrase}`;
      if (existingPairs.has(pairKey)) continue;
      const current = phraseCounts.get(pairKey);
      if (current !== undefined) current.count += 1;
      else phraseCounts.set(pairKey, { concept, phrase, count: 1, action: record.action });
    }
  }

  const mined: ConceptLexiconEntry[] = [];
  for (const key of [...phraseCounts.keys()].sort(compareCodeUnits)) {
    const entry = phraseCounts.get(key);
    if (entry === undefined || entry.count < minConceptSupport) continue;
    const totalForAction = Math.max(1, actionTotals.get(entry.action) ?? 1);
    const matchWeight = Math.min(1, Math.max(0, Math.round((entry.count / totalForAction) * WEIGHT_PRECISION_FACTOR) / WEIGHT_PRECISION_FACTOR));
    const digest = environmentNodeKeyDigest([entry.concept, entry.phrase]).slice(0, DIGEST_PREFIX_LENGTH);
    mined.push({
      id: `${prefix}.lex.${sanitizeSlug(entry.concept)}.${digest}`,
      concept: entry.concept,
      surfaceForms: [entry.phrase],
      polarity: "neutral",
      partOfSpeech: "phrase",
      layer,
      evidenceGrade: "linguistic_hypothesis",
      matchWeight,
      source: `${source}:trace-miner`
    });
  }
  return mined;
}

function computeRuleStructuralSignature(rule: ConnectionRule): string {
  const normalizedWhen = normalizeConditionClauses(rule.when);
  if (rule.kind === "transition") {
    return serializeCanonicalJson({
      kind: rule.kind,
      when: normalizedWhen.signature,
      do: normalizeTransitionActionSignature(rule.do, normalizedWhen.variableMap),
      expect: normalizeTransitionExpectationsSignature(rule.expect, normalizedWhen.variableMap)
    });
  }
  if (rule.kind === "fact") {
    return serializeCanonicalJson({ kind: rule.kind, stratum: rule.stratum, when: normalizedWhen.signature, assert: rule.assert, assertTruth: rule.assertTruth ?? "true" });
  }
  return serializeCanonicalJson({ kind: rule.kind, when: normalizedWhen.signature, goal: rule.goal, steps: rule.steps, verify: rule.verify });
}

function deduplicateRulesDeterministically(
  rules: readonly ConnectionRule[]
): { readonly rules: readonly ConnectionRule[]; readonly deduplicatedCount: number } {
  const sorted = [...rules].sort((left, right) => {
    const layerDiff = getLayerRank(right.layer) - getLayerRank(left.layer);
    if (layerDiff !== 0) return layerDiff;
    const gradeDiff = getEvidenceGradeRank(right.evidenceGrade) - getEvidenceGradeRank(left.evidenceGrade);
    if (gradeDiff !== 0) return gradeDiff;
    const idDiff = compareCodeUnits(left.id, right.id);
    return idDiff !== 0 ? idDiff : compareCodeUnits(serializeCanonicalJson(left), serializeCanonicalJson(right));
  });
  const seenIds = new Set<string>();
  const seenSignatures = new Set<string>();
  const unique: ConnectionRule[] = [];
  let deduplicatedCount = 0;

  for (const rule of sorted) {
    const signature = computeRuleStructuralSignature(rule);
    if (seenIds.has(rule.id) || seenSignatures.has(signature)) {
      deduplicatedCount += 1;
      continue;
    }
    seenIds.add(rule.id);
    seenSignatures.add(signature);
    unique.push(rule);
  }
  unique.sort((left, right) => compareCodeUnits(left.id, right.id) || compareCodeUnits(left.kind, right.kind));
  return { rules: unique, deduplicatedCount };
}

/**
 * Trains a deterministic, zero-LLM L2 knowledge pack for any `Environment`:
 * compiles optional L1.5 lowered rules, static rules, and support-gated trace-mined rules,
 * enforces `filterRulesByObservabilityGate`, deduplicates deterministically by id and signature,
 * and returns a digest-sealed `KnowledgePack` ready for `.fxkm` emission.
 */
export function trainEnvironmentL2Model(adapter: EnvironmentTrainingAdapter): TrainedEnvironmentPack {
  const envSlug = sanitizeSlug(adapter.environment.id);
  const layer: KnowledgeLayer = adapter.layer ?? "l2_environment";
  const packId = adapter.packId ?? `fluxiq.env.${envSlug}.l2`;
  const packVersion = adapter.packVersion ?? "0.1.0";
  const packName = adapter.packName ?? `${adapter.environment.title} L2 Pack`;
  const source = adapter.sourceId ?? `fluxiq.trainer.${envSlug}`;
  const nowMs = adapter.nowMs ?? 0;

  const loweredCandidates = adapter.lowering !== undefined
    ? lowerAffordanceTemplatesToEnvironment(
        {
          ...adapter.lowering,
          layer: adapter.lowering.layer ?? layer,
          nowMs: adapter.lowering.nowMs ?? nowMs,
          provenanceSource: adapter.lowering.provenanceSource ?? `${source}:uinet`
        },
        adapter.environment
      ).candidateRules
    : [];
  const staticCandidates = adapter.staticRules ?? [];
  const allSteps = flattenSteps(adapter);
  const extracted = extractTraceRecords(adapter, allSteps);
  const rulePrefix = adapter.lowering?.ruleIdPrefix ?? `l2.${envSlug}`;
  const minedCandidates = mineTransitionRulesFromTraces(adapter, extracted.positives, extracted.faultCount, layer, rulePrefix, source, nowMs);
  const allCandidates: ConnectionRule[] = [...loweredCandidates, ...staticCandidates, ...minedCandidates];
  const gated = filterRulesByObservabilityGate(allCandidates, adapter.environment);
  const deduped = deduplicateRulesDeterministically(gated.acceptedRules);

  const seedLexicon = adapter.lexiconSeeds ?? [];
  const minedLexicon = mineLexiconEntriesFromTraces(adapter, extracted.positives, layer, rulePrefix, source);
  const lexById = new Map<string, ConceptLexiconEntry>();
  for (const entry of [...seedLexicon, ...minedLexicon]) {
    if (!lexById.has(entry.id)) lexById.set(entry.id, entry);
  }
  const lexiconEntries = [...lexById.values()].sort((left, right) => compareCodeUnits(left.id, right.id));

  const conceptSet = new Set<string>();
  for (const concept of adapter.conceptSeeds ?? []) {
    if (concept.length > 0) conceptSet.add(concept);
  }
  for (const entry of lexiconEntries) conceptSet.add(entry.concept);
  const concepts = [...conceptSet].sort(compareCodeUnits);
  const facts = [...(adapter.staticFacts ?? [])].sort((left, right) => compareCodeUnits(left.id, right.id));

  const packBody: Omit<KnowledgePack, "digest"> = {
    schemaVersion: "1.0.0",
    id: packId,
    version: packVersion,
    name: packName,
    ...(adapter.packDescription !== undefined ? { description: adapter.packDescription } : {}),
    layer,
    environmentId: adapter.environment.id,
    ...(adapter.license !== undefined ? { license: adapter.license } : {}),
    createdAtMs: nowMs,
    facts,
    lexicon: [...lexiconEntries],
    rules: [...deduped.rules]
  };
  const pack: KnowledgePack = { ...packBody, digest: computeKnowledgePackDigest(packBody) };

  return {
    environmentId: adapter.environment.id,
    packId,
    packVersion,
    layer,
    rules: deduped.rules,
    lexiconEntries,
    concepts,
    facts,
    observabilityReport: gated.report,
    stats: {
      loweredCandidateCount: loweredCandidates.length,
      staticCandidateCount: staticCandidates.length,
      minedCandidateCount: minedCandidates.length,
      totalCandidateCount: allCandidates.length,
      acceptedRuleCount: gated.acceptedRules.length,
      rejectedRuleCount: gated.report.rejectedRuleCount,
      deduplicatedRuleCount: deduped.deduplicatedCount,
      traceStepsSeen: allSteps.length,
      positiveStepsUsed: extracted.positives.length,
      faultStepsSkipped: extracted.faultCount,
      unexpectedStepsSkipped: extracted.unexpectedCount,
      lexiconSeedCount: seedLexicon.length,
      minedLexiconCount: minedLexicon.length,
      conceptCount: concepts.length,
      factCount: facts.length
    },
    pack
  };
}
