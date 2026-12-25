import { computeKnowledgePackDigest } from "@fluxiq/contracts/connections";
import type {
  ConceptLexiconEntry,
  ConnectionRule,
  FactRule,
  KnowledgeFact,
  KnowledgePack,
  MethodRule,
  TransitionRule
} from "@fluxiq/contracts/connections";
import { environmentNodeKeyDigest } from "@fluxiq/contracts/environment-nodes";
import type { Environment } from "@fluxiq/contracts/environment-nodes";
import { compareCodeUnits, getEvidenceGradeRank, getLayerRank } from "./ranking.ts";
import { buildRelationClosureIndex } from "./relation-closures.ts";
import type { CompiledKnowledgeBase, FactRuleStratumBucket } from "./types.ts";

function normalizeSurfaceForm(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, " ");
}

function compareRulePriority(left: ConnectionRule, right: ConnectionRule): number {
  const layerDiff = getLayerRank(right.layer) - getLayerRank(left.layer);
  if (layerDiff !== 0) return layerDiff;
  const gradeDiff = getEvidenceGradeRank(right.evidenceGrade) - getEvidenceGradeRank(left.evidenceGrade);
  if (gradeDiff !== 0) return gradeDiff;
  return compareCodeUnits(left.id, right.id);
}

/**
 * Ancestors of a concept along `is_a`, computed when first asked and remembered. A full
 * Global Model holds ~100,000 concepts; building every closure up front cost gigabytes for
 * answers nobody asked for. Each closure is the union of its parents' memoized closures.
 */
function createLazyClosure(
  edges: ReadonlyMap<string, ReadonlySet<string>>
): (concept: string) => ReadonlySet<string> {
  const memo = new Map<string, ReadonlySet<string>>();
  const inProgress = new Set<string>();
  const closureOf = (concept: string): ReadonlySet<string> => {
    const known = memo.get(concept);
    if (known !== undefined) return known;
    // A cycle in source data (A is_a B is_a A) must terminate; the partial set is correct for it.
    if (inProgress.has(concept)) return new Set<string>();
    inProgress.add(concept);
    const reached = new Set<string>();
    for (const next of edges.get(concept) ?? []) {
      if (next === concept) continue;
      reached.add(next);
      for (const beyond of closureOf(next)) {
        if (beyond !== concept) reached.add(beyond);
      }
    }
    inProgress.delete(concept);
    memo.set(concept, reached);
    return reached;
  };
  return closureOf;
}

function invertEdges(edges: ReadonlyMap<string, ReadonlySet<string>>): Map<string, Set<string>> {
  const inverted = new Map<string, Set<string>>();
  for (const [child, parents] of edges) {
    for (const parent of parents) {
      const children = inverted.get(parent);
      if (children !== undefined) children.add(child);
      else inverted.set(parent, new Set([child]));
    }
  }
  return inverted;
}

/**
 * Compiles an ordered sequence of layered `KnowledgePack`s (`l1_global` -> `l2_environment`
 * -> `l2_5_workspace` -> `l3_task`) into an immutable, read-only indexed knowledge base.
 */
export function compileKnowledgeBase(
  packs: readonly KnowledgePack[],
  environment?: Environment
): CompiledKnowledgeBase {
  const seenPackIds = new Set<string>();
  let previousLayerRank = -1;
  const packDigestParts: string[] = [];

  for (const pack of packs) {
    if (seenPackIds.has(pack.id)) {
      throw new Error(`knowledge_base.duplicate_pack_id:${pack.id}`);
    }

    const currentRank = getLayerRank(pack.layer);
    if (currentRank < previousLayerRank) {
      throw new Error(
        `knowledge_base.invalid_pack_layer_order:${pack.id}(${pack.layer})`
      );
    }
    previousLayerRank = currentRank;

    if (pack.dependsOn !== undefined) {
      for (const depId of pack.dependsOn) {
        if (!seenPackIds.has(depId)) {
          throw new Error(
            `knowledge_base.missing_pack_dependency:${pack.id}->${depId}`
          );
        }
      }
    }

    if (environment !== undefined && pack.environmentId !== undefined && pack.environmentId !== environment.id) {
      throw new Error(
        `knowledge_base.environment_mismatch:${pack.id}(expected=${environment.id},actual=${pack.environmentId})`
      );
    }

    const computedDigest = computeKnowledgePackDigest(pack);
    if (pack.digest !== undefined && pack.digest !== computedDigest) {
      throw new Error(`knowledge_base.digest_mismatch:${pack.id}`);
    }

    seenPackIds.add(pack.id);
    packDigestParts.push(`${pack.id}@${pack.version}:${computedDigest}`);
  }

  const facts: KnowledgeFact[] = [];
  const factsById = new Map<string, KnowledgeFact>();
  const factsByPredicate = new Map<string, KnowledgeFact[]>();
  const directParentsByConcept = new Map<string, Set<string>>();

  const lexicon: ConceptLexiconEntry[] = [];
  const lexiconById = new Map<string, ConceptLexiconEntry>();
  const lexiconByConcept = new Map<string, ConceptLexiconEntry[]>();
  const lexiconBySurfaceForm = new Map<string, ConceptLexiconEntry[]>();

  const factRules: FactRule[] = [];
  const transitionRules: TransitionRule[] = [];
  const methodRules: MethodRule[] = [];
  const rulesById = new Map<string, ConnectionRule>();

  for (const pack of packs) {
    for (const fact of pack.facts) {
      facts.push(fact);
      factsById.set(fact.id, fact);

      const byPred = factsByPredicate.get(fact.predicate);
      if (byPred !== undefined) {
        byPred.push(fact);
      } else {
        factsByPredicate.set(fact.predicate, [fact]);
      }

      if (fact.predicate === "is_a" && fact.args.length === 2) {
        const childArg = fact.args[0];
        const parentArg = fact.args[1];
        if (
          childArg?.kind === "literal" &&
          typeof childArg.value === "string" &&
          parentArg?.kind === "literal" &&
          typeof parentArg.value === "string"
        ) {
          let parents = directParentsByConcept.get(childArg.value);
          if (parents === undefined) {
            parents = new Set<string>();
            directParentsByConcept.set(childArg.value, parents);
          }
          parents.add(parentArg.value);
        }
      }
    }

    for (const entry of pack.lexicon) {
      lexicon.push(entry);
      lexiconById.set(entry.id, entry);

      const byConcept = lexiconByConcept.get(entry.concept);
      if (byConcept !== undefined) {
        byConcept.push(entry);
      } else {
        lexiconByConcept.set(entry.concept, [entry]);
      }

      const forms = [...entry.surfaceForms, ...(entry.synonyms ?? [])];
      const seenFormsForEntry = new Set<string>();
      for (const rawForm of forms) {
        const normalized = normalizeSurfaceForm(rawForm);
        if (normalized.length === 0 || seenFormsForEntry.has(normalized)) continue;
        seenFormsForEntry.add(normalized);
        const byForm = lexiconBySurfaceForm.get(normalized);
        if (byForm !== undefined) {
          byForm.push(entry);
        } else {
          lexiconBySurfaceForm.set(normalized, [entry]);
        }
      }
    }

    for (const rule of pack.rules) {
      rulesById.set(rule.id, rule);
      if (rule.kind === "fact") {
        factRules.push(rule);
      } else if (rule.kind === "transition") {
        transitionRules.push(rule);
      } else {
        methodRules.push(rule);
      }
    }
  }

  const directChildrenByConcept = invertEdges(directParentsByConcept);
  const ancestorsOf = createLazyClosure(directParentsByConcept);
  const descendantsOf = createLazyClosure(directChildrenByConcept);
  const relations = buildRelationClosureIndex(
    facts,
    directParentsByConcept,
    directChildrenByConcept
  );

  const stratumMap = new Map<number, FactRule[]>();
  const factRulesByPredicate = new Map<string, FactRule[]>();
  for (const rule of factRules) {
    const bucket = stratumMap.get(rule.stratum);
    if (bucket !== undefined) {
      bucket.push(rule);
    } else {
      stratumMap.set(rule.stratum, [rule]);
    }

    const byPred = factRulesByPredicate.get(rule.assert.predicate);
    if (byPred !== undefined) {
      byPred.push(rule);
    } else {
      factRulesByPredicate.set(rule.assert.predicate, [rule]);
    }
  }

  const factRulesByStratum: FactRuleStratumBucket[] = [...stratumMap.entries()]
    .sort((left, right) => left[0] - right[0])
    .map(([stratum, bucketRules]) => ({
      stratum,
      rules: Object.freeze([...bucketRules].sort(compareRulePriority))
    }));

  const sortedFactRules = [...factRules].sort((left, right) => {
    const stratumDiff = left.stratum - right.stratum;
    if (stratumDiff !== 0) return stratumDiff;
    return compareRulePriority(left, right);
  });

  const sortedTransitionRules = [...transitionRules].sort(compareRulePriority);
  const transitionRulesByAction = new Map<string, TransitionRule[]>();
  for (const rule of sortedTransitionRules) {
    const byAction = transitionRulesByAction.get(rule.do.action);
    if (byAction !== undefined) {
      byAction.push(rule);
    } else {
      transitionRulesByAction.set(rule.do.action, [rule]);
    }
  }

  const sortedMethodRules = [...methodRules].sort(compareRulePriority);
  const methodRulesByGoalPredicate = new Map<string, MethodRule[]>();
  for (const rule of sortedMethodRules) {
    const byGoal = methodRulesByGoalPredicate.get(rule.goal.predicate);
    if (byGoal !== undefined) {
      byGoal.push(rule);
    } else {
      methodRulesByGoalPredicate.set(rule.goal.predicate, [rule]);
    }
  }

  const modelDigest =
    packDigestParts.length > 0
      ? environmentNodeKeyDigest(packDigestParts)
      : environmentNodeKeyDigest(["empty_knowledge_base"]);

  const isSubtypeOf = (child: string, ancestor: string): boolean => {
    if (child === ancestor) return true;
    return ancestorsOf(child).has(ancestor);
  };

  return {
    modelDigest,
    packIds: Object.freeze(packs.map((pack) => pack.id)),
    packs: Object.freeze([...packs]),
    ...(environment !== undefined ? { environmentId: environment.id } : {}),
    facts: Object.freeze(facts),
    factsById,
    factsByPredicate,
    directParentsByConcept,
    ancestorsOf,
    descendantsOf,
    isSubtypeOf,
    relations,
    lexicon: Object.freeze(lexicon),
    lexiconById,
    lexiconByConcept,
    lexiconBySurfaceForm,
    factRules: Object.freeze(sortedFactRules),
    factRulesByStratum: Object.freeze(factRulesByStratum),
    factRulesByPredicate,
    transitionRules: Object.freeze(sortedTransitionRules),
    transitionRulesByAction,
    methodRules: Object.freeze(sortedMethodRules),
    methodRulesByGoalPredicate,
    rulesById
  };
}
