import {
  methodRuleSchema, serializeCanonicalJson, transitionRuleSchema,
  type ActionSafetyLevel, type ConceptLexiconEntry, type ConditionClause, type ContrastiveProofTree,
  type FactAtom, type FactTerm, type GoalSpec, type KnowledgeLayer, type MethodRule, type MethodStep,
  type TransitionActionSpec, type TransitionExpectation, type TransitionRule
} from "@fluxiq/contracts/connections";
import type { JsonValue } from "@fluxiq/contracts/core";
import {
  environmentNodeKeyDigest, isAttributeExposedToReasoner, isEnvironmentNodeAttributeShown, isEnvironmentNodeReference,
  type Environment, type EnvironmentNodeAttributeMap, type EnvironmentNodeAttributeValue, type EnvironmentView
} from "@fluxiq/contracts/environment-nodes";
import { automationStudioSecretNamedKey } from "../../loop-limits/index.ts";
import { analyzeText } from "../grounding/index.ts";
import { compareCodeUnits, isSecretAttributeName } from "../knowledge-base/index.ts";
import { ingestEnvironmentView, type GroundTextCallback, type WorkingMemoryNodeSnapshot, type WorkingMemoryState } from "../working-memory/index.ts";
import { extractGroundViewAtoms, isJsonPrimitive, TARGET_VAR_TERM } from "./expectation-induction.ts";

const PARENT_VAR_TERM: FactTerm = Object.freeze({ kind: "variable", name: "$parent", valueType: "nodeId" });
const ID_DIGEST_HEX_CHARS = 8;
const PRECISION_FACTOR = 10_000;
const LONG_NUMERIC_VALUE_THRESHOLD = 10_000_000;
const SHORT_TOKEN_FLOOR = 2;
const DEFAULT_CONCEPT_STRENGTH = 0.85;
const SAFETY_RANK: Readonly<Record<ActionSafetyLevel, number>> = { read_only: 0, reversible: 1, lasting: 2 };
const STRUCTURAL_ATTRIBUTES = new Set<string>([
  "role", "kind", "entityKind", "entityType", "regionRole", "listRole", "controlShape",
  "visualRole", "layer", "zone", "iconMeaning", "type", "status", "lifecycleState",
  "state", "category", "variant", "primary", "disabled", "checked", "selected", "expanded", "active"
]);
const TEXT_ATTRIBUTES = new Set<string>(["label", "name", "title", "heading", "text", "caption", "summary", "description", "actionLabel"]);
const VOLATILE_ATTRIBUTES = new Set<string>([
  "id", "nodeId", "key", "uuid", "ref", "index", "timestamp", "createdAt", "updatedAt",
  "x", "y", "width", "height", "top", "left", "right", "bottom"
]);
const EMAIL_LITERAL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const SSN_LITERAL_RE = /(?:^|[^\d])\d{3}-\d{2}-\d{4}(?:[^\d]|$)/;
const PHONE_LITERAL_RE = /(?:^|[^\d])(?:\+\d{1,3}[\s.-]?)?(?:\(\d{2,4}\)[\s.-]?|\d{3}[\s.-])\d{3}[\s.-]\d{4}(?:[^\d]|$)/;
const INTL_PHONE_LITERAL_RE = /(?:^|[^\d])\+\d[\d\s().-]{7,16}\d(?:[^\d]|$)/;
const GROUPED_DIGITS_LITERAL_RE = /(?:^|[^\d])\d{3,4}(?:[\s-]\d{3,4}){2,3}(?:[^\d]|$)/;
const LONG_DIGITS_LITERAL_RE = /\d{8,}/;
const PURE_DIGITS_RE = /^\d+$/;
const JWT_LITERAL_RE = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/;
const SECRET_PREFIX_LITERAL_RE = /\b(?:bearer\s+[A-Za-z0-9._~+/-]{8,}|sk-[A-Za-z0-9_-]{10,}|pk_live_[A-Za-z0-9]{10,}|ghp_[A-Za-z0-9]{16,})\b/i;
const HARD_NEGATIVE_SOURCE_PRIORITY: Readonly<Record<HarvestedHardNegativeSource, number>> = {
  proof_tree_overridden_winner: 0,
  proof_tree_runner_up: 1,
  sibling_node: 2,
  same_action_node: 3
};

/** One demonstrated action from a human or opt-in external teacher. */
export type DemonstratedAction = { readonly action: string; readonly targetNodeId?: string; readonly targetRef?: string; readonly params?: Readonly<Record<string, JsonValue>>; readonly dataReturned?: JsonValue };
type CommonCompileOptions = { readonly name?: string; readonly description?: string; readonly layer?: KnowledgeLayer; readonly source?: string; readonly lexicon?: readonly ConceptLexiconEntry[]; readonly groundText?: GroundTextCallback; readonly minSafety?: ActionSafetyLevel; readonly nowMs?: number };
/** Input accepted by `compileContrastiveDemoRule`. */
export type CompileContrastiveDemoInput = CommonCompileOptions & { readonly beforeView: EnvironmentView; readonly chosenAction: DemonstratedAction; readonly afterView: EnvironmentView; readonly environment: Environment; readonly contrastiveProofTree?: ContrastiveProofTree; readonly ruleId?: string; readonly contextKey?: string; readonly sampleId?: string };
/** Origin classification for each harvested contrastive hard negative. */
export type HarvestedHardNegativeSource = "proof_tree_overridden_winner" | "proof_tree_runner_up" | "sibling_node" | "same_action_node";
/** Metadata describing one hard negative harvested from the proof tree or view context. */
export type HarvestedHardNegative = { readonly source: HarvestedHardNegativeSource; readonly nodeId?: string; readonly ruleId?: string; readonly action?: string; readonly reason?: string };
/** Value-free audit entry recording a secret or PII item stripped during compilation. */
export type DemoScrubbedItem = { readonly location: "when.attribute" | "when.literal" | "do.param" | "expect.attribute" | "expect.context" | "expect.literal" | "goal.clause"; readonly key: string; readonly reason: string };
/** Fail-closed safety classification attached to a compiled demonstration rule or sequence. */
export type CompiledDemoSafetyMetadata = { readonly level: ActionSafetyLevel; readonly isLasting: boolean; readonly requiresPermission: boolean; readonly reason: string };
/** Non-sensitive structural summary of the observed diff between beforeView and afterView. */
export type ObservedDiffSummary = { readonly nodesAddedCount: number; readonly nodesRemovedCount: number; readonly contextChangedFields: readonly string[]; readonly targetAttrsChanged: readonly string[]; readonly otherAttrsChanged: readonly string[]; readonly hasDataReturned: boolean };
/** Output of `compileContrastiveDemoRule`. */
export type ContrastiveDemoCompileResult = { readonly ok: boolean; readonly rule?: TransitionRule; readonly fullyDiscriminated: boolean; readonly safety: CompiledDemoSafetyMetadata; readonly harvestedHardNegatives: readonly HarvestedHardNegative[]; readonly remainingHardNegativeIds: readonly string[]; readonly scrubbedItems: readonly DemoScrubbedItem[]; readonly observedDiffSummary?: ObservedDiffSummary; readonly reasons: readonly string[] };
/** One demonstrated step inside a multi-step sequence compilation request. */
export type DemonstratedStep = Omit<CompileContrastiveDemoInput, "environment" | keyof CommonCompileOptions> & { readonly name?: string; readonly description?: string; readonly observedAtMs?: number };
/** Optional settings controlling `compileDemonstratedSequence`. */
export type CompileDemonstratedSequenceOptions = CommonCompileOptions & { readonly chunkId?: string; readonly compiledFlowId?: string };
/** Output of `compileDemonstratedSequence` containing per-step rules and a reusable MethodRule macro. */
export type CompiledDemonstratedSequenceResult = { readonly ok: boolean; readonly rules: readonly TransitionRule[]; readonly stepResults: readonly ContrastiveDemoCompileResult[]; readonly macroRule?: MethodRule; readonly safety: CompiledDemoSafetyMetadata; readonly derivedFromRules: readonly string[]; readonly scrubbedItems: readonly DemoScrubbedItem[]; readonly reasons: readonly string[] };
type CandidateClause = { readonly clause: ConditionClause; readonly canonicalKey: string; readonly tier: number; readonly isParent: boolean; readonly valueLength: number; readonly matchStrength: number; readonly rejectedNegativeIds: ReadonlySet<string> };
type ScrubSink = { readonly items: DemoScrubbedItem[]; readonly seen: Set<string> };
type ConceptEntry = { readonly concept: string; readonly polarity: string; readonly strength: number };

const sanitizeSlug = (raw: string): string => raw.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "demo";
const clauseKey = (clause: ConditionClause): string => serializeCanonicalJson({ atom: clause.atom, expectedTruth: clause.expectedTruth ?? "true" });
const isSecretKeyName = (key: string): boolean => isSecretAttributeName(key) || automationStudioSecretNamedKey(key);
const roundStrength = (vals: readonly number[]): number =>
  vals.length === 0 ? 0 : Math.min(1, Math.max(0, Math.round((vals.reduce((s, v) => s + v, 0) / vals.length) * PRECISION_FACTOR) / PRECISION_FACTOR));

function recordScrubbed(sink: ScrubSink, item: DemoScrubbedItem): void {
  const key = `${item.location}::${item.key}::${item.reason}`;
  if (sink.seen.has(key)) return;
  sink.seen.add(key);
  sink.items.push(item);
}

/** Checks whether a JSON value contains PII-like or secret-like content; returns a reason code or `undefined`. */
export function detectSensitiveLiteralReason(value: JsonValue | undefined): string | undefined {
  if (value === undefined || value === null || typeof value === "boolean") return undefined;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return "non_finite_number";
    return Number.isInteger(value) && Math.abs(value) >= LONG_NUMERIC_VALUE_THRESHOLD ? "long_numeric_literal" : undefined;
  }
  if (typeof value === "string") {
    if (EMAIL_LITERAL_RE.test(value)) return "email_literal";
    if (SSN_LITERAL_RE.test(value)) return "ssn_literal";
    if (PHONE_LITERAL_RE.test(value) || INTL_PHONE_LITERAL_RE.test(value)) return "phone_literal";
    if (JWT_LITERAL_RE.test(value) || SECRET_PREFIX_LITERAL_RE.test(value)) return "secret_literal";
    if (GROUPED_DIGITS_LITERAL_RE.test(value) || LONG_DIGITS_LITERAL_RE.test(value)) return "long_numeric_literal";
    return undefined;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const reason = detectSensitiveLiteralReason(item);
      if (reason !== undefined) return reason;
    }
    return undefined;
  }
  for (const key of Object.keys(value).sort(compareCodeUnits)) {
    if (isSecretKeyName(key)) return "secret_attribute_name";
    const reason = detectSensitiveLiteralReason(value[key]);
    if (reason !== undefined) return reason;
  }
  return undefined;
}

function checkExposedAttribute(attribute: string, environment: Environment, nodeSecretNames: ReadonlySet<string>) {
  if (attribute === "ref" || nodeSecretNames.has(attribute)) return { ok: false as const, reason: "node_marked_secret", isScrubbed: true };
  if (isSecretKeyName(attribute)) return { ok: false as const, reason: "secret_attribute_name", isScrubbed: true };
  const decl = environment.attributes[attribute];
  if (decl === undefined) return { ok: false as const, reason: "undeclared_attribute", isScrubbed: false };
  if (isEnvironmentNodeReference(decl)) return { ok: false as const, reason: "node_reference_attribute", isScrubbed: true };
  if (!isAttributeExposedToReasoner(decl) || !isEnvironmentNodeAttributeShown(decl)) return { ok: false as const, reason: "hidden_attribute", isScrubbed: true };
  return { ok: true as const };
}

function toAttributeMap(attributes: Readonly<Record<string, JsonValue>>): EnvironmentNodeAttributeMap {
  const out: EnvironmentNodeAttributeMap = {};
  for (const [key, value] of Object.entries(attributes)) {
    if (typeof value === "string" || typeof value === "boolean" || typeof value === "number") out[key] = value;
    else if (Array.isArray(value) && value.every((item): item is string => typeof item === "string")) out[key] = value;
    else if (value !== null && typeof value === "object") {
      const entries = Object.entries(value);
      if (entries.every((pair): pair is [string, string] => typeof pair[1] === "string")) out[key] = Object.fromEntries(entries) as EnvironmentNodeAttributeValue;
    }
  }
  return out;
}

function resolveActionSafety(
  environment: Environment, action: DemonstratedAction, targetNode: WorkingMemoryNodeSnapshot | undefined,
  proofTree: ContrastiveProofTree | undefined, minSafety: ActionSafetyLevel | undefined
): CompiledDemoSafetyMetadata {
  const decl = environment.actions[action.action];
  let level: ActionSafetyLevel = "lasting";
  let reason = "undeclared_action_unknown_risk";
  if (decl?.lasting !== undefined) reason = `declared_lasting:${decl.lasting}`;
  else if (decl !== undefined && (decl.returns === undefined || decl.returns === "data" || decl.returns === "view")) {
    level = decl.returns === "data" ? "read_only" : "reversible";
    reason = level === "read_only" ? "declared_read_only_action" : "declared_reversible_action";
  } else if (decl !== undefined) reason = "unknown_action_returns_kind";
  if (level !== "lasting" && environment.lastingAct !== undefined) {
    try {
      const dynamicLasting = environment.lastingAct({
        action: action.action, params: action.params !== undefined ? { ...action.params } : {},
        nodes: targetNode !== undefined ? { target: toAttributeMap(targetNode.attributes) } : {}
      });
      if (dynamicLasting !== undefined) {
        level = "lasting";
        reason = `dynamic_lasting:${dynamicLasting}`;
      }
    } catch (error) {
      level = "lasting";
      reason = `lasting_check_failed:${error instanceof Error ? error.name : "error"}`;
    }
  }
  const blockedInTree = proofTree?.runnerUps.some(
    (ru) => ru.reason === "blocked_by_safety" && (ru.ruleId.includes(action.action) || (ru.failedConditions?.some(
      (c) => c.atom.predicate === "offers_action" && c.atom.args[1]?.kind === "literal" && c.atom.args[1].value === action.action
    ) ?? false))
  );
  if (level !== "lasting" && blockedInTree) {
    level = "lasting";
    reason = "proof_tree_blocked_by_safety";
  }
  if (minSafety !== undefined && SAFETY_RANK[minSafety] > SAFETY_RANK[level]) {
    level = minSafety;
    reason = `min_safety_floor:${minSafety}`;
  }
  return { level, isLasting: level === "lasting", requiresPermission: level === "lasting", reason };
}

function resolveTargetNodeId(beforeWm: WorkingMemoryState, action: DemonstratedAction) {
  if (action.targetNodeId !== undefined) {
    return beforeWm.nodes.has(action.targetNodeId)
      ? { ok: true as const, nodeId: action.targetNodeId }
      : { ok: false as const, reason: `Chosen target nodeId "${action.targetNodeId}" was not found in beforeView.` };
  }
  if (action.targetRef !== undefined) {
    for (const nodeId of [...beforeWm.nodes.keys()].sort(compareCodeUnits)) {
      if (beforeWm.resolveRef(nodeId) === action.targetRef) return { ok: true as const, nodeId };
    }
    return { ok: false as const, reason: "Chosen targetRef could not be resolved to any visible node in beforeView." };
  }
  return { ok: true as const };
}

function harvestHardNegatives(
  beforeWm: WorkingMemoryState,
  chosenAction: string,
  targetNodeId: string | undefined,
  proofTree: ContrastiveProofTree | undefined
): { readonly entries: readonly HarvestedHardNegative[]; readonly negativeNodes: readonly WorkingMemoryNodeSnapshot[] } {
  const bestByNodeId = new Map<string, HarvestedHardNegative>();
  const ruleOnly: HarvestedHardNegative[] = [];
  const register = (entry: HarvestedHardNegative): void => {
    if (entry.nodeId === undefined || entry.nodeId === targetNodeId || !beforeWm.nodes.has(entry.nodeId)) return;
    const prev = bestByNodeId.get(entry.nodeId);
    if (prev === undefined || HARD_NEGATIVE_SOURCE_PRIORITY[entry.source] < HARD_NEGATIVE_SOURCE_PRIORITY[prev.source]) {
      bestByNodeId.set(entry.nodeId, entry);
    }
  };
  if (proofTree !== undefined) {
    const winnerTarget = proofTree.winner?.action?.target;
    if (winnerTarget?.kind === "nodeId" && winnerTarget.nodeId !== targetNodeId) {
      register({
        source: "proof_tree_overridden_winner",
        nodeId: winnerTarget.nodeId,
        ...(proofTree.winner?.ruleId !== undefined ? { ruleId: proofTree.winner.ruleId } : {}),
        ...(proofTree.winner?.action?.action !== undefined ? { action: proofTree.winner.action.action } : {}),
        reason: "overridden_winner"
      });
    }
    for (const ru of proofTree.runnerUps) {
      let foundNode = false;
      for (const clause of ru.failedConditions ?? []) {
        for (const arg of clause.atom.args) {
          if (arg.kind === "nodeId" && arg.nodeId !== targetNodeId && beforeWm.nodes.has(arg.nodeId)) {
            foundNode = true;
            register({ source: "proof_tree_runner_up", nodeId: arg.nodeId, ruleId: ru.ruleId, reason: ru.reason });
          }
        }
      }
      if (!foundNode) ruleOnly.push({ source: "proof_tree_runner_up", ruleId: ru.ruleId, reason: ru.reason });
    }
  }
  const targetNode = targetNodeId !== undefined ? beforeWm.nodes.get(targetNodeId) : undefined;
  for (const nodeId of [...beforeWm.nodes.keys()].sort(compareCodeUnits)) {
    if (nodeId === targetNodeId) continue;
    const node = beforeWm.nodes.get(nodeId);
    if (node === undefined || !node.actions.includes(chosenAction)) continue;
    const isSibling = targetNode !== undefined && node.parentId === targetNode.parentId;
    register({ source: isSibling ? "sibling_node" : "same_action_node", nodeId, action: chosenAction, reason: isSibling ? "same_parent_same_action" : "same_action_other_region" });
  }
  const nodeEntries = [...bestByNodeId.values()].sort(
    (a, b) => HARD_NEGATIVE_SOURCE_PRIORITY[a.source] - HARD_NEGATIVE_SOURCE_PRIORITY[b.source] || compareCodeUnits(a.nodeId ?? "", b.nodeId ?? "")
  );
  ruleOnly.sort((a, b) => compareCodeUnits(a.ruleId ?? "", b.ruleId ?? ""));
  const negativeNodes = nodeEntries
    .map((entry) => (entry.nodeId !== undefined ? beforeWm.nodes.get(entry.nodeId) : undefined))
    .filter((node): node is WorkingMemoryNodeSnapshot => node !== undefined);
  return { entries: [...nodeEntries, ...ruleOnly], negativeNodes };
}

function collectNodeConcepts(wm: WorkingMemoryState, nodeId: string): Map<string, ConceptEntry> {
  const map = new Map<string, ConceptEntry>();
  for (const obs of wm.observationsByNodeId.get(nodeId) ?? []) {
    if (obs.truth !== "true" || obs.predicate !== "phrase_concept") continue;
    const [nodeArg, conceptArg, polarityArg] = obs.args;
    if (nodeArg?.kind !== "nodeId" || nodeArg.nodeId !== nodeId) continue;
    if (conceptArg?.kind !== "literal" || typeof conceptArg.value !== "string") continue;
    if (polarityArg?.kind !== "literal" || typeof polarityArg.value !== "string") continue;
    if (detectSensitiveLiteralReason(conceptArg.value) !== undefined || detectSensitiveLiteralReason(polarityArg.value) !== undefined) continue;
    const key = `${conceptArg.value}::${polarityArg.value}`;
    const strength = obs.matchStrength ?? DEFAULT_CONCEPT_STRENGTH;
    const prev = map.get(key);
    if (prev === undefined || strength > prev.strength) {
      map.set(key, { concept: conceptArg.value, polarity: polarityArg.value, strength });
    }
  }
  return map;
}

function nodeMatchesTextToken(node: WorkingMemoryNodeSnapshot, attribute: string, token: string): boolean {
  if (node.secretAttributeNames.includes(attribute)) return false;
  const raw = node.attributes[attribute];
  if (typeof raw !== "string" || raw.length === 0) return false;
  const analyzed = analyzeText(raw);
  const analyzedToken = analyzeText(token);
  if (analyzed.normalized.length === 0 || analyzedToken.normalized.length === 0) return false;
  return ` ${analyzed.normalized} `.includes(` ${analyzedToken.normalized} `) || analyzed.lemmas.join(" ").includes(analyzedToken.lemmas.join(" "));
}

function collectNodeCandidates(
  wm: WorkingMemoryState, environment: Environment, node: WorkingMemoryNodeSnapshot, varTerm: FactTerm,
  isParent: boolean, negativeNodes: readonly WorkingMemoryNodeSnapshot[], sink: ScrubSink, out: CandidateClause[], seenCanonical: Set<string>
): void {
  const secretNames = new Set<string>(node.secretAttributeNames);
  const tierOffset = isParent ? 4 : 0;
  const resolveTarget = (neg: WorkingMemoryNodeSnapshot) => isParent ? (neg.parentId !== undefined ? wm.nodes.get(neg.parentId) : undefined) : neg;
  const push = (clause: ConditionClause, tier: number, valueLength: number, matchStrength: number, matcher: (c: WorkingMemoryNodeSnapshot) => boolean): void => {
    const key = clauseKey(clause);
    if (seenCanonical.has(key)) return;
    seenCanonical.add(key);
    const rejectedNegativeIds = new Set<string>();
    for (const neg of negativeNodes) if (!matcher(neg)) rejectedNegativeIds.add(neg.nodeId);
    out.push({ clause, canonicalKey: key, tier, isParent, valueLength, matchStrength, rejectedNegativeIds });
  };
  for (const secretName of secretNames) recordScrubbed(sink, { location: "when.attribute", key: secretName, reason: "node_marked_secret" });
  for (const attr of Object.keys(node.attributes).sort(compareCodeUnits)) {
    const attrCheck = checkExposedAttribute(attr, environment, secretNames);
    if (!attrCheck.ok) {
      if (attrCheck.isScrubbed) recordScrubbed(sink, { location: "when.attribute", key: attr, reason: attrCheck.reason });
      continue;
    }
    const rawValue = node.attributes[attr];
    if (!isJsonPrimitive(rawValue)) continue;
    const sensitiveReason = detectSensitiveLiteralReason(rawValue);
    if (sensitiveReason !== undefined) {
      recordScrubbed(sink, { location: "when.literal", key: attr, reason: sensitiveReason });
      continue;
    }
    if (VOLATILE_ATTRIBUTES.has(attr)) continue;
    if (TEXT_ATTRIBUTES.has(attr) && typeof rawValue === "string") {
      const tokens = [...new Set(analyzeText(rawValue).tokens)].filter((t) => t.length >= SHORT_TOKEN_FLOOR && !PURE_DIGITS_RE.test(t)).sort(compareCodeUnits);
      for (const token of tokens) {
        if (detectSensitiveLiteralReason(token) !== undefined) continue;
        push(
          { atom: { predicate: "text_contains", args: [varTerm, { kind: "literal", value: attr }, { kind: "literal", value: token }] }, expectedTruth: "true" },
          tierOffset + 2, token.length, 0,
          (neg) => {
            const target = resolveTarget(neg);
            return target !== undefined && nodeMatchesTextToken(target, attr, token);
          }
        );
      }
    }
    push(
      { atom: { predicate: "node_attr", args: [varTerm, { kind: "literal", value: attr }, { kind: "literal", value: rawValue }] }, expectedTruth: "true" },
      tierOffset + (STRUCTURAL_ATTRIBUTES.has(attr) ? 0 : 3), String(rawValue).length, 0,
      (neg) => {
        const target = resolveTarget(neg);
        return target !== undefined && !target.secretAttributeNames.includes(attr) && serializeCanonicalJson(target.attributes[attr] ?? null) === serializeCanonicalJson(rawValue);
      }
    );
  }
  const concepts = collectNodeConcepts(wm, node.nodeId);
  for (const key of [...concepts.keys()].sort(compareCodeUnits)) {
    const entry = concepts.get(key);
    if (entry === undefined) continue;
    push(
      { atom: { predicate: "phrase_concept", args: [varTerm, { kind: "literal", value: entry.concept }, { kind: "literal", value: entry.polarity }] }, expectedTruth: "true" },
      tierOffset + 1, entry.concept.length + entry.polarity.length, entry.strength,
      (neg) => {
        const target = resolveTarget(neg);
        return target !== undefined && collectNodeConcepts(wm, target.nodeId).has(key);
      }
    );
  }
}

function selectMinimalClauses(action: string, candidates: readonly CandidateClause[], negativeNodes: readonly WorkingMemoryNodeSnapshot[], hasTargetNode: boolean) {
  const anchor: ConditionClause[] = hasTargetNode ? [{ atom: { predicate: "offers_action", args: [TARGET_VAR_TERM, { kind: "literal", value: action }] }, expectedTruth: "true" }] : [];
  const uncovered = new Set<string>(negativeNodes.filter((neg) => !hasTargetNode || neg.actions.includes(action)).map((neg) => neg.nodeId));
  const initialActive = [...uncovered];
  const emit = (kept: readonly CandidateClause[], remainingNegativeIds: string[]) => {
    const clauses = [...anchor];
    if (kept.some((item) => item.isParent)) clauses.push({ atom: { predicate: "child_of", args: [TARGET_VAR_TERM, PARENT_VAR_TERM] }, expectedTruth: "true" });
    const selectedStrengths = kept.filter((item) => item.matchStrength > 0).map((item) => item.matchStrength);
    for (const item of kept) clauses.push(item.clause);
    return { clauses, selectedStrengths, remainingNegativeIds, fullyDiscriminated: remainingNegativeIds.length === 0, eliminatedCount: negativeNodes.length - remainingNegativeIds.length };
  };
  if (uncovered.size === 0) {
    const bestAnchor = [...candidates].sort((a, b) => a.tier - b.tier || a.valueLength - b.valueLength || compareCodeUnits(a.canonicalKey, b.canonicalKey))[0];
    return emit(bestAnchor !== undefined ? [bestAnchor] : [], []);
  }
  const chosen: CandidateClause[] = [];
  const chosenKeys = new Set<string>();
  let hasParent = false;
  while (uncovered.size > 0) {
    let best: CandidateClause | undefined;
    let bestGain = 0;
    let bestCost = 1;
    for (const c of candidates) {
      if (chosenKeys.has(c.canonicalKey)) continue;
      let gain = 0;
      for (const negId of uncovered) if (c.rejectedNegativeIds.has(negId)) gain += 1;
      if (gain === 0) continue;
      const cost = c.isParent && !hasParent ? 2 : 1;
      const better = best === undefined || gain * bestCost > bestGain * cost || (
        gain * bestCost === bestGain * cost && (c.tier < best.tier || (c.tier === best.tier && (c.valueLength < best.valueLength || (c.valueLength === best.valueLength && compareCodeUnits(c.canonicalKey, best.canonicalKey) < 0))))
      );
      if (better) {
        best = c;
        bestGain = gain;
        bestCost = cost;
      }
    }
    if (best === undefined) break;
    chosen.push(best);
    chosenKeys.add(best.canonicalKey);
    if (best.isParent) hasParent = true;
    for (const negId of best.rejectedNegativeIds) uncovered.delete(negId);
  }
  const required = initialActive.filter((negId) => !uncovered.has(negId));
  const kept = [...chosen];
  for (let idx = kept.length - 1; idx >= 0; idx -= 1) {
    const others = kept.filter((_, i) => i !== idx);
    if (required.every((negId) => others.some((item) => item.rejectedNegativeIds.has(negId)))) kept.splice(idx, 1);
  }
  return emit(kept, [...uncovered].sort(compareCodeUnits));
}

function buildSafeActionSpec(chosenAction: DemonstratedAction, targetNodeId: string | undefined, sink: ScrubSink): TransitionActionSpec {
  const safeParams: Record<string, FactTerm> = {};
  for (const key of Object.keys(chosenAction.params ?? {}).sort(compareCodeUnits)) {
    if (targetNodeId !== undefined && key === "target") continue;
    if (isSecretKeyName(key)) {
      recordScrubbed(sink, { location: "do.param", key, reason: "secret_attribute_name" });
      continue;
    }
    const raw = chosenAction.params?.[key];
    const reason = detectSensitiveLiteralReason(raw);
    if (!isJsonPrimitive(raw)) {
      if (reason !== undefined) recordScrubbed(sink, { location: "do.param", key, reason });
      continue;
    }
    if (reason !== undefined) {
      recordScrubbed(sink, { location: "do.param", key, reason });
      safeParams[key] = { kind: "variable", name: `$${sanitizeSlug(key).replace(/-/g, "_")}`, valueType: typeof raw };
    } else {
      safeParams[key] = { kind: "literal", value: raw };
    }
  }
  return {
    action: chosenAction.action,
    ...(targetNodeId !== undefined ? { target: TARGET_VAR_TERM } : {}),
    ...(Object.keys(safeParams).length > 0 ? { params: safeParams } : {})
  };
}

function deriveAddedNodePattern(afterWm: WorkingMemoryState, addedIds: readonly string[], environment: Environment): FactAtom | undefined {
  for (const attr of ["role", "kind", "entityKind", "status"]) {
    if (!checkExposedAttribute(attr, environment, new Set<string>()).ok) continue;
    const values = new Set<string>();
    let valid = addedIds.length > 0;
    for (const id of addedIds) {
      const node = afterWm.nodes.get(id);
      const val = node?.attributes[attr];
      if (node === undefined || node.secretAttributeNames.includes(attr) || typeof val !== "string" || detectSensitiveLiteralReason(val) !== undefined) {
        valid = false;
        break;
      }
      values.add(val);
    }
    if (valid && values.size === 1) {
      const [onlyValue] = values;
      if (onlyValue !== undefined) {
        return { predicate: "node_attr", args: [{ kind: "variable", name: "$added", valueType: "nodeId" }, { kind: "literal", value: attr }, { kind: "literal", value: onlyValue }] };
      }
    }
  }
  return undefined;
}

function scrubExpectedValue(nextValue: JsonValue | undefined, key: string, sink: ScrubSink): FactTerm | undefined {
  if (!isJsonPrimitive(nextValue)) return undefined;
  const reason = detectSensitiveLiteralReason(nextValue);
  if (reason === undefined) return { kind: "literal", value: nextValue };
  recordScrubbed(sink, { location: "expect.literal", key, reason });
  return undefined;
}

function pickCommonOptions(options: CommonCompileOptions): Omit<CommonCompileOptions, "name" | "description"> {
  return {
    ...(options.layer !== undefined ? { layer: options.layer } : {}),
    ...(options.source !== undefined ? { source: options.source } : {}),
    ...(options.lexicon !== undefined ? { lexicon: options.lexicon } : {}),
    ...(options.groundText !== undefined ? { groundText: options.groundText } : {}),
    ...(options.minSafety !== undefined ? { minSafety: options.minSafety } : {})
  };
}

function synthesizeExpectations(
  beforeWm: WorkingMemoryState, afterWm: WorkingMemoryState, environment: Environment, targetNodeId: string | undefined, sink: ScrubSink
): { readonly expectations: TransitionExpectation[]; readonly summary: ObservedDiffSummary } {
  const diff = afterWm.diffFromPrevious ?? { nodesAdded: [], nodesRemoved: [], attrsChanged: [], contextChanged: [] };
  const expectations: TransitionExpectation[] = [];
  const contextChangedFields: string[] = [];
  const targetAttrsChanged: string[] = [];
  const otherAttrsChanged: string[] = [];
  for (const change of diff.contextChanged) {
    if (isSecretKeyName(change.field)) {
      recordScrubbed(sink, { location: "expect.context", key: change.field, reason: "secret_attribute_name" });
      continue;
    }
    contextChangedFields.push(change.field);
    const expectedValue = scrubExpectedValue(change.nextValue, `context.${change.field}`, sink);
    expectations.push({ kind: "context_changed", field: change.field, ...(expectedValue !== undefined ? { expectedValue } : {}) });
  }
  for (const change of diff.attrsChanged) {
    const owner = afterWm.nodes.get(change.nodeId) ?? beforeWm.nodes.get(change.nodeId);
    const attrCheck = checkExposedAttribute(change.attribute, environment, new Set<string>(owner?.secretAttributeNames ?? []));
    if (!attrCheck.ok) {
      if (attrCheck.isScrubbed) recordScrubbed(sink, { location: "expect.attribute", key: change.attribute, reason: attrCheck.reason });
      continue;
    }
    if (targetNodeId !== undefined && change.nodeId === targetNodeId) {
      targetAttrsChanged.push(change.attribute);
      const expectedValue = scrubExpectedValue(change.nextValue, change.attribute, sink);
      expectations.push({ kind: "attr_changed", target: TARGET_VAR_TERM, attribute: change.attribute, ...(expectedValue !== undefined ? { expectedValue } : {}) });
    } else {
      otherAttrsChanged.push(change.attribute);
      if (STRUCTURAL_ATTRIBUTES.has(change.attribute) && isJsonPrimitive(change.nextValue) && detectSensitiveLiteralReason(change.nextValue) === undefined) {
        expectations.push({
          kind: "fact",
          atom: { predicate: "node_attr", args: [{ kind: "variable", name: `$effect_${String(otherAttrsChanged.length - 1)}`, valueType: "nodeId" }, { kind: "literal", value: change.attribute }, { kind: "literal", value: change.nextValue }] },
          truth: "true"
        });
      }
    }
  }
  if (targetNodeId !== undefined && diff.nodesRemoved.includes(targetNodeId)) expectations.push({ kind: "node_removed", target: TARGET_VAR_TERM });
  if (diff.nodesAdded.length > 0) {
    const nodePattern = deriveAddedNodePattern(afterWm, diff.nodesAdded, environment);
    expectations.push({ kind: "node_added", nodeVar: "$added", ...(nodePattern !== undefined ? { nodePattern } : {}) });
  }
  if (diff.dataReturned !== undefined) expectations.push({ kind: "data_returned", valueVar: "$data" });
  const beforeGround = extractGroundViewAtoms(beforeWm.observations, undefined, environment);
  const afterGround = extractGroundViewAtoms(afterWm.observations, undefined, environment);
  for (const key of [...afterGround.keys()].sort(compareCodeUnits)) {
    const atom = afterGround.get(key);
    if (beforeGround.has(key) || atom === undefined || atom.predicate === "view_context") continue;
    if (atom.args.some((arg) => arg.kind === "literal" && detectSensitiveLiteralReason(arg.value) !== undefined)) continue;
    expectations.push({ kind: "fact", atom, truth: "true" });
  }
  return {
    expectations,
    summary: {
      nodesAddedCount: diff.nodesAdded.length, nodesRemovedCount: diff.nodesRemoved.length,
      contextChangedFields: [...new Set(contextChangedFields)].sort(compareCodeUnits),
      targetAttrsChanged: [...new Set(targetAttrsChanged)].sort(compareCodeUnits),
      otherAttrsChanged: [...new Set(otherAttrsChanged)].sort(compareCodeUnits),
      hasDataReturned: diff.dataReturned !== undefined
    }
  };
}

function findLeakInAtom(atom: FactAtom): string | undefined {
  const attrArg = atom.args[1];
  if ((atom.predicate === "node_attr" || atom.predicate === "attr_changed") && attrArg?.kind === "literal" && typeof attrArg.value === "string") {
    if (attrArg.value === "ref" || isSecretKeyName(attrArg.value)) return `secret_attribute:${attrArg.value}`;
  }
  for (const arg of atom.args) {
    if (arg.kind === "literal") {
      const reason = detectSensitiveLiteralReason(arg.value);
      if (reason !== undefined) return reason;
    }
  }
  return undefined;
}

function findLeakInRule(rule: TransitionRule): string | undefined {
  for (const clause of rule.when) {
    const leak = findLeakInAtom(clause.atom);
    if (leak !== undefined) return leak;
  }
  for (const [key, term] of Object.entries(rule.do.params ?? {})) {
    if (isSecretKeyName(key)) return `secret_param:${key}`;
    const leak = term.kind === "literal" ? detectSensitiveLiteralReason(term.value) : undefined;
    if (leak !== undefined) return leak;
  }
  for (const exp of rule.expect) {
    if (exp.kind === "fact") {
      const leak = findLeakInAtom(exp.atom);
      if (leak !== undefined) return leak;
    } else if (exp.kind === "attr_changed" || exp.kind === "context_changed") {
      const name = exp.kind === "attr_changed" ? exp.attribute : exp.field;
      if (isSecretKeyName(name)) return `secret_${exp.kind}:${name}`;
      const leak = exp.expectedValue?.kind === "literal" ? detectSensitiveLiteralReason(exp.expectedValue.value) : undefined;
      if (leak !== undefined) return leak;
    } else if (exp.kind === "node_added" && exp.nodePattern !== undefined) {
      const leak = findLeakInAtom(exp.nodePattern);
      if (leak !== undefined) return leak;
    }
  }
  return undefined;
}

function failCompile(
  safety: CompiledDemoSafetyMetadata,
  reasons: readonly string[],
  scrubbedItems: readonly DemoScrubbedItem[] = [],
  harvestedHardNegatives: readonly HarvestedHardNegative[] = [],
  remainingHardNegativeIds: readonly string[] = [],
  observedDiffSummary?: ObservedDiffSummary
): ContrastiveDemoCompileResult {
  return {
    ok: false,
    fullyDiscriminated: false,
    safety,
    harvestedHardNegatives,
    remainingHardNegativeIds,
    scrubbedItems,
    ...(observedDiffSummary !== undefined ? { observedDiffSummary } : {}),
    reasons
  };
}

/** Pure symbolic 1-shot compiler turning one verified demo or opt-in teacher step into a safe `TransitionRule`. */
export function compileContrastiveDemoRule(input: CompileContrastiveDemoInput): ContrastiveDemoCompileResult {
  const { beforeView, chosenAction, afterView, environment, contrastiveProofTree } = input;
  const sink: ScrubSink = { items: [], seen: new Set<string>() };
  const nowMs = input.nowMs ?? contrastiveProofTree?.decidedAtMs ?? 0;
  if (!Object.hasOwn(environment.actions, chosenAction.action)) {
    return failCompile({ level: "lasting", isLasting: true, requiresPermission: true, reason: "undeclared_action_unknown_risk" }, [`Action "${chosenAction.action}" is not declared on environment "${environment.id}".`]);
  }
  const wmBase = { environment, ...(input.lexicon !== undefined ? { lexicon: input.lexicon } : {}), ...(input.groundText !== undefined ? { groundText: input.groundText } : {}) };
  const beforeWm = ingestEnvironmentView({ ...wmBase, view: beforeView, viewSequence: 0, observedAtMs: nowMs });
  const targetRes = resolveTargetNodeId(beforeWm, chosenAction);
  if (!targetRes.ok) return failCompile(resolveActionSafety(environment, chosenAction, undefined, contrastiveProofTree, input.minSafety), [targetRes.reason]);
  const targetNodeId = targetRes.nodeId;
  const targetNode = targetNodeId !== undefined ? beforeWm.nodes.get(targetNodeId) : undefined;
  const safety = resolveActionSafety(environment, chosenAction, targetNode, contrastiveProofTree, input.minSafety);
  if (targetNode !== undefined && !targetNode.actions.includes(chosenAction.action)) {
    return failCompile(safety, [`Target node "${targetNode.nodeId}" does not offer action "${chosenAction.action}".`]);
  }
  const afterWm = ingestEnvironmentView({ ...wmBase, view: afterView, previous: beforeWm, viewSequence: 1, observedAtMs: nowMs + 1, ...(chosenAction.dataReturned !== undefined ? { dataReturned: chosenAction.dataReturned } : {}) });
  const harvested = harvestHardNegatives(beforeWm, chosenAction.action, targetNodeId, contrastiveProofTree);
  const candidates: CandidateClause[] = [];
  const seenCanonical = new Set<string>();
  if (targetNode !== undefined) {
    collectNodeCandidates(beforeWm, environment, targetNode, TARGET_VAR_TERM, false, harvested.negativeNodes, sink, candidates, seenCanonical);
    const parentNode = targetNode.parentId !== undefined ? beforeWm.nodes.get(targetNode.parentId) : undefined;
    if (parentNode !== undefined) collectNodeCandidates(beforeWm, environment, parentNode, PARENT_VAR_TERM, true, harvested.negativeNodes, sink, candidates, seenCanonical);
  }
  const selected = selectMinimalClauses(chosenAction.action, candidates, harvested.negativeNodes, targetNode !== undefined);
  if (harvested.negativeNodes.length > 0 && selected.eliminatedCount === 0) {
    return failCompile(safety, [sink.items.length > 0 ? "Candidate distinguishing attributes were scrubbed as secret/PII." : "No safe structural or semantic predicate separated the target from hard negatives."], sink.items, harvested.entries, selected.remainingNegativeIds);
  }
  const actionSpec = buildSafeActionSpec(chosenAction, targetNodeId, sink);
  const { expectations, summary } = synthesizeExpectations(beforeWm, afterWm, environment, targetNodeId, sink);
  const digest = environmentNodeKeyDigest([environment.id, chosenAction.action, serializeCanonicalJson(selected.clauses), serializeCanonicalJson(actionSpec), serializeCanonicalJson(expectations)]).slice(0, ID_DIGEST_HEX_CHARS);
  const sampleId = input.sampleId ?? `demo:${input.contextKey ?? beforeWm.context.screen ?? digest}`;
  const rule = transitionRuleSchema.parse({
    kind: "transition", id: input.ruleId ?? `demo.${sanitizeSlug(chosenAction.action)}.${digest}`,
    ...(input.name !== undefined ? { name: input.name } : {}), ...(input.description !== undefined ? { description: input.description } : {}),
    layer: input.layer ?? "l2_5_workspace", evidenceGrade: selected.fullyDiscriminated ? "hypothesis" : "needs_refinement",
    provenance: {
      supportCount: 1, distinctContextCount: 1, logicalCounterexampleCount: 0, environmentFaultCount: 0,
      specificity: selected.clauses.length, recencyMs: nowMs, linguisticMatchStrength: roundStrength(selected.selectedStrengths),
      supportIds: [sampleId], logicalCounterexampleIds: [], source: input.source ?? "learning.contrastive_demo_compiler", updatedAtMs: nowMs
    },
    when: selected.clauses, do: actionSpec, expect: expectations, safety: safety.level
  });
  const leak = findLeakInRule(rule);
  if (leak !== undefined) return failCompile(safety, [`Fail-closed safety gate rejected compiled rule due to residual sensitive content (${leak}).`], sink.items, harvested.entries, selected.remainingNegativeIds, summary);
  const reasons = [`Compiled ${safety.level} TransitionRule "${rule.id}" with ${String(rule.when.length)} precondition clause(s) and ${String(rule.expect.length)} verified expectation(s).`];
  if (!selected.fullyDiscriminated) reasons.push(`Rule remains partially ambiguous (${String(selected.remainingNegativeIds.length)} hard negative(s) remaining); marked needs_refinement.`);
  if (sink.items.length > 0) reasons.push(`Scrubbed ${String(sink.items.length)} secret/PII item(s) during compilation.`);
  if (safety.isLasting) reasons.push(`Preserved fail-closed lasting safety (${safety.reason}).`);
  return { ok: true, rule, fullyDiscriminated: selected.fullyDiscriminated, safety, harvestedHardNegatives: harvested.entries, remainingHardNegativeIds: selected.remainingNegativeIds, scrubbedItems: sink.items, observedDiffSummary: summary, reasons };
}

function renameStepVar(term: FactTerm, stepIndex: number): FactTerm {
  if (term.kind !== "variable") return term;
  if (term.name === "$target") return { ...term, name: `$step_${String(stepIndex)}_target` };
  if (term.name === "$parent") return { ...term, name: `$step_${String(stepIndex)}_parent` };
  return term;
}

function renameStepAction(action: TransitionActionSpec, stepIndex: number): TransitionActionSpec {
  const params = action.params !== undefined
    ? Object.fromEntries(Object.keys(action.params).sort(compareCodeUnits).map((k) => [k, renameStepVar(action.params![k]!, stepIndex)]))
    : undefined;
  return {
    action: action.action,
    ...(action.target !== undefined ? { target: renameStepVar(action.target, stepIndex) } : {}),
    ...(params !== undefined && Object.keys(params).length > 0 ? { params } : {})
  };
}

function deriveSafeGoalAndVerify(goal: GoalSpec, environment: Environment, finalRule: TransitionRule, sink: ScrubSink) {
  const verify: ConditionClause[] = [];
  const seen = new Set<string>();
  for (const clause of [...(goal.kind === "achieve_facts" ? goal.facts : []), ...(goal.verify ?? [])]) {
    const leak = findLeakInAtom(clause.atom);
    if (leak !== undefined) {
      recordScrubbed(sink, { location: "goal.clause", key: clause.atom.predicate, reason: leak });
      continue;
    }
    const key = clauseKey(clause);
    if (!seen.has(key)) {
      seen.add(key);
      verify.push(clause);
    }
  }
  if (verify.length === 0) {
    for (const exp of finalRule.expect) {
      if (exp.kind === "context_changed" && exp.expectedValue !== undefined) {
        verify.push({ atom: { predicate: "view_context", args: [{ kind: "literal", value: exp.field }, exp.expectedValue] }, expectedTruth: "true" });
      } else if (exp.kind === "fact") {
        verify.push({ atom: exp.atom, expectedTruth: exp.truth ?? "true" });
      }
    }
  }
  const fallback: FactAtom = { predicate: `demo_goal_${sanitizeSlug(goal.id ?? environment.id).replace(/-/g, "_")}`, args: [{ kind: "literal", value: environment.id }] };
  return { goalAtom: verify[0]?.atom ?? fallback, verify };
}

/** Compiles a verified multi-step demo sequence into `TransitionRule[]` and a reusable zero-LLM `MethodRule` macro. */
export function compileDemonstratedSequence(
  steps: readonly DemonstratedStep[],
  environment: Environment,
  goal: GoalSpec,
  options: CompileDemonstratedSequenceOptions = {}
): CompiledDemonstratedSequenceResult {
  if (steps.length === 0) {
    return {
      ok: false, rules: [], stepResults: [], derivedFromRules: [], scrubbedItems: [],
      safety: {
        level: options.minSafety ?? "read_only", isLasting: options.minSafety === "lasting",
        requiresPermission: options.minSafety === "lasting",
        reason: options.minSafety !== undefined ? `min_safety_floor:${options.minSafety}` : "empty_sequence"
      },
      reasons: ["Cannot compile an empty demonstrated sequence."]
    };
  }
  const stepResults: ContrastiveDemoCompileResult[] = [];
  const rules: TransitionRule[] = [];
  const sink: ScrubSink = { items: [], seen: new Set<string>() };
  let highestSafety: CompiledDemoSafetyMetadata = { level: "read_only", isLasting: false, requiresPermission: false, reason: "sequence_default" };
  for (let index = 0; index < steps.length; index += 1) {
    const step = steps[index]!;
    const result = compileContrastiveDemoRule({
      ...step,
      environment,
      ...pickCommonOptions(options),
      sampleId: step.sampleId ?? `demo_seq:${sanitizeSlug(goal.id ?? environment.id)}:step_${String(index)}`,
      nowMs: options.nowMs ?? step.observedAtMs ?? step.contrastiveProofTree?.decidedAtMs ?? 0
    });
    stepResults.push(result);
    for (const item of result.scrubbedItems) recordScrubbed(sink, item);
    if (SAFETY_RANK[result.safety.level] > SAFETY_RANK[highestSafety.level]) highestSafety = result.safety;
    if (!result.ok || result.rule === undefined) {
      return {
        ok: false, rules, stepResults, safety: highestSafety, derivedFromRules: rules.map((r) => r.id),
        scrubbedItems: sink.items, reasons: [`Step ${String(index)} failed compilation: ${result.reasons.join(" ")}`]
      };
    }
    rules.push(result.rule);
  }
  const firstRule = rules[0]!;
  const macroWhen: ConditionClause[] = firstRule.when.map((clause) => ({
    atom: { predicate: clause.atom.predicate, args: clause.atom.args.map((arg) => renameStepVar(arg, 0)) },
    ...(clause.expectedTruth !== undefined ? { expectedTruth: clause.expectedTruth } : {})
  }));
  const macroSteps: MethodStep[] = rules.map((rule, index) => ({ kind: "action", action: renameStepAction(rule.do, index), ruleId: rule.id }));
  const { goalAtom, verify } = deriveSafeGoalAndVerify(goal, environment, rules[rules.length - 1]!, sink);
  const derivedFromRules = rules.map((rule) => rule.id);
  const digest = environmentNodeKeyDigest([
    environment.id, goal.id ?? goalAtom.predicate, serializeCanonicalJson(derivedFromRules),
    serializeCanonicalJson(macroWhen), serializeCanonicalJson(macroSteps)
  ]).slice(0, ID_DIGEST_HEX_CHARS);
  const createdAtMs = options.nowMs ?? Math.max(...rules.map((r) => r.provenance.updatedAtMs ?? 0));
  const macroRule = methodRuleSchema.parse({
    kind: "method",
    id: options.chunkId ?? `demo.macro.${sanitizeSlug(goal.id ?? goalAtom.predicate)}.${digest}`,
    name: options.name ?? `Demonstrated sequence for ${goal.id ?? goalAtom.predicate}`,
    description: options.description ?? `Zero-LLM macro compiled from ${String(rules.length)} verified demonstration step(s).`,
    layer: options.layer ?? "l2_5_workspace",
    evidenceGrade: rules.some((r) => r.evidenceGrade === "needs_refinement") ? "needs_refinement" : "hypothesis",
    provenance: {
      supportCount: rules.length, distinctContextCount: 1, logicalCounterexampleCount: 0, environmentFaultCount: 0,
      specificity: macroWhen.length + macroSteps.length, recencyMs: createdAtMs,
      linguisticMatchStrength: roundStrength(rules.map((r) => r.provenance.linguisticMatchStrength)),
      supportIds: rules.flatMap((r) => r.provenance.supportIds), logicalCounterexampleIds: [],
      source: options.source ?? "learning.contrastive_demo_compiler", updatedAtMs: createdAtMs
    },
    goal: goalAtom, when: macroWhen, steps: macroSteps, verify,
    lineage: {
      derivedFromRules,
      derivedFromObservationIds: rules.flatMap((r) => r.provenance.supportIds),
      ...(options.compiledFlowId !== undefined ? { compiledFlowId: options.compiledFlowId } : {}),
      createdAtMs
    },
    enabled: true
  });
  const reasons = [`Compiled ${String(rules.length)} step rule(s) and macro "${macroRule.id}" (safety=${highestSafety.level}).`];
  if (sink.items.length > 0) reasons.push(`Scrubbed ${String(sink.items.length)} secret/PII item(s) across the sequence.`);
  return { ok: true, rules, stepResults, macroRule, safety: highestSafety, derivedFromRules, scrubbedItems: sink.items, reasons };
}
