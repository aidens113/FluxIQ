import { EVIDENCE_GRADES, evidenceConfidenceScore, KNOWLEDGE_LAYERS } from "@fluxiq/contracts/connections";
import type {
  EvidenceGrade,
  FactAtom,
  InspectorDimensionDescriptor,
  InspectorDimensionValue,
  InspectorEdgeKind,
  InspectorGraphEdge,
  InspectorGraphNode,
  InspectorGraphSnapshot,
  InspectorItemDetail,
  InspectorItemPayload,
  KnowledgeLayer,
  RuleProvenance
} from "@fluxiq/contracts/connections";
import { compareCodeUnits, getEvidenceGradeRank, getLayerRank } from "./ranking.ts";
import type { CompiledKnowledgeBase, InspectorProjectionOptions } from "./types.ts";

const FACT_RELATION_EDGE_KINDS = new Set<InspectorEdgeKind>([
  "is_a",
  "part_of",
  "contains",
  "indicates",
  "negates",
  "has_property"
]);

function conceptNodeId(concept: string): string {
  return `concept:${concept}`;
}

function asRelationEdgeKind(predicate: string): InspectorEdgeKind | undefined {
  return FACT_RELATION_EDGE_KINDS.has(predicate as InspectorEdgeKind)
    ? (predicate as InspectorEdgeKind)
    : undefined;
}

function formatFactLabel(predicate: string, args: FactAtom["args"]): string {
  const renderedArgs = args.map((arg) => {
    if (arg.kind === "literal") return String(arg.value);
    if (arg.kind === "nodeId") return arg.nodeId;
    return `?${arg.name}`;
  });
  return `${predicate}(${renderedArgs.join(", ")})`;
}

type ConceptAccumulator = {
  readonly concept: string;
  layer: KnowledgeLayer;
  evidenceGrade: EvidenceGrade;
  readonly relatedFactIds: Set<string>;
  readonly lexiconEntryIds: Set<string>;
};

type ProjectedGraphInternal = {
  readonly snapshot: InspectorGraphSnapshot;
  readonly nodesById: Map<string, InspectorGraphNode>;
  readonly payloadById: Map<string, InspectorItemPayload>;
  readonly provenanceById: Map<string, RuleProvenance>;
  readonly incomingById: Map<string, InspectorGraphEdge[]>;
  readonly outgoingById: Map<string, InspectorGraphEdge[]>;
};

function collectConceptLiterals(atom: FactAtom, knownConcepts: ReadonlySet<string>): string[] {
  const matched: string[] = [];
  if (knownConcepts.has(atom.predicate)) {
    matched.push(atom.predicate);
  }
  for (const arg of atom.args) {
    if (arg.kind === "literal" && typeof arg.value === "string" && knownConcepts.has(arg.value)) {
      matched.push(arg.value);
    }
  }
  return matched;
}

function buildNumericBounds(
  nodes: readonly InspectorGraphNode[],
  key: string
): { readonly min?: number; readonly max?: number } {
  let min: number | undefined;
  let max: number | undefined;
  for (const node of nodes) {
    const value = node.dimensions[key];
    if (typeof value !== "number" || !Number.isFinite(value)) continue;
    if (min === undefined || value < min) min = value;
    if (max === undefined || value > max) max = value;
  }
  return {
    ...(min !== undefined ? { min } : {}),
    ...(max !== undefined ? { max } : {})
  };
}

function buildDimensionDescriptors(nodes: readonly InspectorGraphNode[]): InspectorDimensionDescriptor[] {
  const supportBounds = buildNumericBounds(nodes, "supportCount");
  const contextBounds = buildNumericBounds(nodes, "distinctContextCount");
  const specificityBounds = buildNumericBounds(nodes, "specificity");
  const counterexampleBounds = buildNumericBounds(nodes, "logicalCounterexampleCount");
  const recencyBounds = buildNumericBounds(nodes, "recencyMs");

  return [
    {
      key: "layer",
      label: "Knowledge Layer",
      description: "Layered model tier where the item resides.",
      valueType: "categorical",
      categories: [...KNOWLEDGE_LAYERS],
      filterable: true,
      sortable: true
    },
    {
      key: "evidenceGrade",
      label: "Evidence Grade",
      description: "Primary discrete confidence gate for the knowledge item.",
      valueType: "categorical",
      categories: [...EVIDENCE_GRADES],
      filterable: true,
      sortable: true
    },
    {
      key: "supportCount",
      label: "Support Count",
      description: "Number of verified supporting observations for a rule.",
      valueType: "numeric",
      ...supportBounds,
      filterable: true,
      sortable: true
    },
    {
      key: "distinctContextCount",
      label: "Distinct Contexts",
      description: "Count of distinct environments or scopes corroborating a rule.",
      valueType: "numeric",
      ...contextBounds,
      filterable: true,
      sortable: true
    },
    {
      key: "specificity",
      label: "Specificity",
      description: "Bound constraint specificity score for rule ranking.",
      valueType: "numeric",
      ...specificityBounds,
      filterable: true,
      sortable: true
    },
    {
      key: "logicalCounterexampleCount",
      label: "Logical Counterexamples",
      description: "Count of logical refutations (strictly separate from transport faults).",
      valueType: "numeric",
      ...counterexampleBounds,
      filterable: true,
      sortable: true
    },
    {
      key: "recencyMs",
      label: "Recency",
      description: "Timestamp in milliseconds of the most recent supporting update.",
      valueType: "timestamp_ms",
      ...recencyBounds,
      unit: "ms",
      filterable: true,
      sortable: true
    }
  ];
}

function buildRuleDimensions(
  layer: KnowledgeLayer,
  evidenceGrade: EvidenceGrade,
  provenance: RuleProvenance,
  extra?: Record<string, InspectorDimensionValue>
): Record<string, InspectorDimensionValue> {
  return {
    layer,
    evidenceGrade,
    supportCount: provenance.supportCount,
    distinctContextCount: provenance.distinctContextCount,
    specificity: provenance.specificity,
    logicalCounterexampleCount: provenance.logicalCounterexampleCount,
    environmentFaultCount: provenance.environmentFaultCount,
    recencyMs: provenance.recencyMs,
    linguisticMatchStrength: provenance.linguisticMatchStrength,
    ...(extra ?? {})
  };
}

function projectInternal(
  kb: CompiledKnowledgeBase,
  options?: InspectorProjectionOptions
): ProjectedGraphInternal {
  const concepts = new Map<string, ConceptAccumulator>();

  function touchConcept(
    concept: string,
    layer: KnowledgeLayer,
    evidenceGrade: EvidenceGrade,
    factId?: string,
    lexiconId?: string
  ): void {
    const existing = concepts.get(concept);
    if (existing === undefined) {
      concepts.set(concept, {
        concept,
        layer,
        evidenceGrade,
        relatedFactIds: new Set(factId !== undefined ? [factId] : []),
        lexiconEntryIds: new Set(lexiconId !== undefined ? [lexiconId] : [])
      });
      return;
    }
    if (getLayerRank(layer) < getLayerRank(existing.layer)) {
      existing.layer = layer;
    }
    if (getEvidenceGradeRank(evidenceGrade) > getEvidenceGradeRank(existing.evidenceGrade)) {
      existing.evidenceGrade = evidenceGrade;
    }
    if (factId !== undefined) existing.relatedFactIds.add(factId);
    if (lexiconId !== undefined) existing.lexiconEntryIds.add(lexiconId);
  }

  for (const fact of kb.facts) {
    if (asRelationEdgeKind(fact.predicate) !== undefined && fact.args.length === 2) {
      const leftArg = fact.args[0];
      const rightArg = fact.args[1];
      if (leftArg?.kind === "literal" && typeof leftArg.value === "string") {
        touchConcept(leftArg.value, fact.layer, fact.evidenceGrade, fact.id);
      }
      if (rightArg?.kind === "literal" && typeof rightArg.value === "string") {
        touchConcept(rightArg.value, fact.layer, fact.evidenceGrade, fact.id);
      }
    }
  }

  for (const entry of kb.lexicon) {
    touchConcept(entry.concept, entry.layer, entry.evidenceGrade, undefined, entry.id);
    for (const negated of entry.negatesConcepts ?? []) {
      touchConcept(negated, entry.layer, entry.evidenceGrade, undefined, entry.id);
    }
  }

  const knownConcepts = new Set<string>(concepts.keys());
  const nodesById = new Map<string, InspectorGraphNode>();
  const payloadById = new Map<string, InspectorItemPayload>();
  const provenanceById = new Map<string, RuleProvenance>();
  const factIdToNodeId = new Map<string, string>();
  const lexiconIdToNodeId = new Map<string, string>();
  const ruleIdToNodeId = new Map<string, string>();

  function allocateNodeId(preferredId: string, kindPrefix: string): string {
    if (!nodesById.has(preferredId)) return preferredId;
    return `${kindPrefix}:${preferredId}`;
  }

  // 1. Concept nodes
  for (const conceptName of [...concepts.keys()].sort(compareCodeUnits)) {
    const acc = concepts.get(conceptName);
    if (acc === undefined) continue;
    const id = conceptNodeId(conceptName);
    nodesById.set(id, {
      id,
      kind: "concept",
      label: conceptName,
      layer: acc.layer,
      evidenceGrade: acc.evidenceGrade,
      dimensions: {
        layer: acc.layer,
        evidenceGrade: acc.evidenceGrade,
        relatedFactCount: acc.relatedFactIds.size,
        lexiconEntryCount: acc.lexiconEntryIds.size
      }
    });
    payloadById.set(id, {
      kind: "concept",
      concept: conceptName,
      relatedFactIds: [...acc.relatedFactIds].sort(compareCodeUnits),
      lexiconEntryIds: [...acc.lexiconEntryIds].sort(compareCodeUnits)
    });
  }

  // 2. Fact nodes
  for (const fact of kb.facts) {
    const id = allocateNodeId(fact.id, "fact");
    factIdToNodeId.set(fact.id, id);
    nodesById.set(id, {
      id,
      kind: "fact",
      label: formatFactLabel(fact.predicate, fact.args),
      layer: fact.layer,
      evidenceGrade: fact.evidenceGrade,
      dimensions: {
        layer: fact.layer,
        evidenceGrade: fact.evidenceGrade,
        predicate: fact.predicate
      },
      ...(fact.source !== undefined ? { tags: [fact.source] } : {})
    });
    payloadById.set(id, { kind: "fact", fact });
  }

  // 3. Lexicon nodes
  for (const entry of kb.lexicon) {
    const id = allocateNodeId(entry.id, "lexicon");
    lexiconIdToNodeId.set(entry.id, id);
    nodesById.set(id, {
      id,
      kind: "lexicon",
      label: `${entry.concept}: ${entry.surfaceForms.join(", ")}`,
      layer: entry.layer,
      evidenceGrade: entry.evidenceGrade,
      dimensions: {
        layer: entry.layer,
        evidenceGrade: entry.evidenceGrade,
        polarity: entry.polarity,
        ...(entry.matchWeight !== undefined ? { matchWeight: entry.matchWeight } : {})
      },
      ...(entry.partOfSpeech !== undefined ? { tags: [entry.partOfSpeech] } : {})
    });
    payloadById.set(id, { kind: "lexicon", entry });
  }

  // 4. FactRule nodes
  for (const rule of kb.factRules) {
    const id = allocateNodeId(rule.id, "fact_rule");
    ruleIdToNodeId.set(rule.id, id);
    nodesById.set(id, {
      id,
      kind: "fact_rule",
      label: rule.name ?? rule.id,
      layer: rule.layer,
      evidenceGrade: rule.evidenceGrade,
      dimensions: buildRuleDimensions(rule.layer, rule.evidenceGrade, rule.provenance, {
        stratum: rule.stratum,
        enabled: rule.enabled !== false
      }),
      tags: [`stratum:${String(rule.stratum)}`]
    });
    payloadById.set(id, { kind: "fact_rule", rule });
    provenanceById.set(id, rule.provenance);
  }

  // 5. TransitionRule nodes
  for (const rule of kb.transitionRules) {
    const id = allocateNodeId(rule.id, "transition_rule");
    ruleIdToNodeId.set(rule.id, id);
    nodesById.set(id, {
      id,
      kind: "transition_rule",
      label: rule.name ?? rule.id,
      layer: rule.layer,
      evidenceGrade: rule.evidenceGrade,
      dimensions: buildRuleDimensions(rule.layer, rule.evidenceGrade, rule.provenance, {
        action: rule.do.action,
        safety: rule.safety,
        enabled: rule.enabled !== false
      }),
      tags: [`action:${rule.do.action}`, `safety:${rule.safety}`]
    });
    payloadById.set(id, { kind: "transition_rule", rule });
    provenanceById.set(id, rule.provenance);
  }

  // 6. MethodRule nodes
  for (const rule of kb.methodRules) {
    const id = allocateNodeId(rule.id, "method_rule");
    ruleIdToNodeId.set(rule.id, id);
    nodesById.set(id, {
      id,
      kind: "method_rule",
      label: rule.name ?? rule.id,
      layer: rule.layer,
      evidenceGrade: rule.evidenceGrade,
      dimensions: buildRuleDimensions(rule.layer, rule.evidenceGrade, rule.provenance, {
        goalPredicate: rule.goal.predicate,
        stepCount: rule.steps.length,
        enabled: rule.enabled !== false
      }),
      tags: [`goal:${rule.goal.predicate}`]
    });
    payloadById.set(id, { kind: "method_rule", rule });
    provenanceById.set(id, rule.provenance);
  }

  // Build deduplicated directed edges
  const edgesByKey = new Map<string, InspectorGraphEdge>();

  function addEdge(
    sourceId: string,
    targetId: string,
    kind: InspectorEdgeKind,
    layer?: KnowledgeLayer,
    label?: string,
    weight?: number,
    evidenceGrade?: EvidenceGrade
  ): void {
    if (!nodesById.has(sourceId) || !nodesById.has(targetId)) return;
    const dedupKey = `${sourceId}|${kind}|${targetId}`;
    if (edgesByKey.has(dedupKey)) return;
    edgesByKey.set(dedupKey, {
      id: `edge:${dedupKey}`,
      sourceId,
      targetId,
      kind,
      ...(label !== undefined ? { label } : {}),
      ...(weight !== undefined ? { weight } : {}),
      ...(evidenceGrade !== undefined ? { confidence: evidenceConfidenceScore(evidenceGrade) } : {}),
      ...(layer !== undefined ? { layer } : {})
    });
  }

  // Fact & taxonomy edges
  for (const fact of kb.facts) {
    const factNodeId = factIdToNodeId.get(fact.id);
    const relationKind = asRelationEdgeKind(fact.predicate);
    if (relationKind !== undefined && fact.args.length === 2) {
      const leftArg = fact.args[0];
      const rightArg = fact.args[1];
      if (
        leftArg?.kind === "literal" &&
        typeof leftArg.value === "string" &&
        rightArg?.kind === "literal" &&
        typeof rightArg.value === "string"
      ) {
        const leftConceptId = conceptNodeId(leftArg.value);
        const rightConceptId = conceptNodeId(rightArg.value);
        addEdge(leftConceptId, rightConceptId, relationKind, fact.layer, fact.predicate, undefined, fact.evidenceGrade);
        if (factNodeId !== undefined) {
          addEdge(factNodeId, leftConceptId, "asserts", fact.layer, fact.predicate, undefined, fact.evidenceGrade);
        }
      }
    }
  }

  // Lexicon -> concept edges
  for (const entry of kb.lexicon) {
    const lexNodeId = lexiconIdToNodeId.get(entry.id);
    if (lexNodeId === undefined) continue;
    addEdge(
      lexNodeId,
      conceptNodeId(entry.concept),
      "grounds_concept",
      entry.layer,
      entry.polarity,
      entry.matchWeight,
      entry.evidenceGrade
    );
    for (const negated of entry.negatesConcepts ?? []) {
      addEdge(lexNodeId, conceptNodeId(negated), "negates", entry.layer, undefined, undefined, entry.evidenceGrade);
    }
  }

  // FactRule dependency and assertion edges
  for (const rule of kb.factRules) {
    const ruleNodeId = ruleIdToNodeId.get(rule.id);
    if (ruleNodeId === undefined) continue;

    for (const clause of rule.when) {
      const producers = kb.factRulesByPredicate.get(clause.atom.predicate) ?? [];
      for (const producer of producers) {
        const producerNodeId = ruleIdToNodeId.get(producer.id);
        if (producerNodeId !== undefined && producerNodeId !== ruleNodeId) {
          addEdge(ruleNodeId, producerNodeId, "depends_on", rule.layer, clause.atom.predicate, undefined, rule.evidenceGrade);
        }
      }
      for (const concept of collectConceptLiterals(clause.atom, knownConcepts)) {
        addEdge(ruleNodeId, conceptNodeId(concept), "depends_on", rule.layer, clause.atom.predicate, undefined, rule.evidenceGrade);
      }
    }

    for (const concept of collectConceptLiterals(rule.assert, knownConcepts)) {
      addEdge(ruleNodeId, conceptNodeId(concept), "asserts", rule.layer, rule.assert.predicate, undefined, rule.evidenceGrade);
    }
  }

  // TransitionRule dependency and expectation edges
  for (const rule of kb.transitionRules) {
    const ruleNodeId = ruleIdToNodeId.get(rule.id);
    if (ruleNodeId === undefined) continue;

    for (const clause of rule.when) {
      const producers = kb.factRulesByPredicate.get(clause.atom.predicate) ?? [];
      for (const producer of producers) {
        const producerNodeId = ruleIdToNodeId.get(producer.id);
        if (producerNodeId !== undefined) {
          addEdge(ruleNodeId, producerNodeId, "depends_on", rule.layer, clause.atom.predicate, undefined, rule.evidenceGrade);
        }
      }
      for (const concept of collectConceptLiterals(clause.atom, knownConcepts)) {
        addEdge(ruleNodeId, conceptNodeId(concept), "depends_on", rule.layer, clause.atom.predicate, undefined, rule.evidenceGrade);
      }
    }

    for (const expectation of rule.expect) {
      if (expectation.kind === "fact") {
        for (const concept of collectConceptLiterals(expectation.atom, knownConcepts)) {
          addEdge(ruleNodeId, conceptNodeId(concept), "asserts", rule.layer, expectation.atom.predicate, undefined, rule.evidenceGrade);
        }
      }
    }
  }

  // MethodRule dependency, decomposition, and lineage edges
  for (const rule of kb.methodRules) {
    const ruleNodeId = ruleIdToNodeId.get(rule.id);
    if (ruleNodeId === undefined) continue;

    for (const clause of rule.when) {
      const producers = kb.factRulesByPredicate.get(clause.atom.predicate) ?? [];
      for (const producer of producers) {
        const producerNodeId = ruleIdToNodeId.get(producer.id);
        if (producerNodeId !== undefined) {
          addEdge(ruleNodeId, producerNodeId, "depends_on", rule.layer, clause.atom.predicate, undefined, rule.evidenceGrade);
        }
      }
      for (const concept of collectConceptLiterals(clause.atom, knownConcepts)) {
        addEdge(ruleNodeId, conceptNodeId(concept), "depends_on", rule.layer, clause.atom.predicate, undefined, rule.evidenceGrade);
      }
    }

    for (const step of rule.steps) {
      if (step.kind === "action") {
        if (step.ruleId !== undefined) {
          const targetRuleNodeId = ruleIdToNodeId.get(step.ruleId);
          if (targetRuleNodeId !== undefined) {
            addEdge(ruleNodeId, targetRuleNodeId, "decomposes_into", rule.layer, step.action.action, undefined, rule.evidenceGrade);
          }
        } else {
          const actionRules = kb.transitionRulesByAction.get(step.action.action) ?? [];
          for (const actionRule of actionRules) {
            const targetRuleNodeId = ruleIdToNodeId.get(actionRule.id);
            if (targetRuleNodeId !== undefined) {
              addEdge(ruleNodeId, targetRuleNodeId, "decomposes_into", rule.layer, step.action.action, undefined, rule.evidenceGrade);
            }
          }
        }
      } else {
        const subgoalMethods = kb.methodRulesByGoalPredicate.get(step.goal.predicate) ?? [];
        for (const subMethod of subgoalMethods) {
          const subNodeId = ruleIdToNodeId.get(subMethod.id);
          if (subNodeId !== undefined && subNodeId !== ruleNodeId) {
            addEdge(ruleNodeId, subNodeId, "decomposes_into", rule.layer, step.goal.predicate, undefined, rule.evidenceGrade);
          }
        }
        for (const concept of collectConceptLiterals(step.goal, knownConcepts)) {
          addEdge(ruleNodeId, conceptNodeId(concept), "decomposes_into", rule.layer, step.goal.predicate, undefined, rule.evidenceGrade);
        }
      }
    }

    for (const sourceRuleId of rule.lineage.derivedFromRules) {
      const sourceNodeId = ruleIdToNodeId.get(sourceRuleId);
      if (sourceNodeId !== undefined) {
        addEdge(ruleNodeId, sourceNodeId, "derived_from", rule.layer, undefined, undefined, rule.evidenceGrade);
      }
    }
  }

  const sortedNodes = [...nodesById.values()].sort((left, right) => compareCodeUnits(left.id, right.id));
  const sortedEdges = [...edgesByKey.values()].sort((left, right) => compareCodeUnits(left.id, right.id));

  const incomingById = new Map<string, InspectorGraphEdge[]>();
  const outgoingById = new Map<string, InspectorGraphEdge[]>();
  for (const edge of sortedEdges) {
    const outList = outgoingById.get(edge.sourceId);
    if (outList !== undefined) {
      outList.push(edge);
    } else {
      outgoingById.set(edge.sourceId, [edge]);
    }
    const inList = incomingById.get(edge.targetId);
    if (inList !== undefined) {
      inList.push(edge);
    } else {
      incomingById.set(edge.targetId, [edge]);
    }
  }

  const countsByKind: Record<string, number> = {};
  const countsByLayer: Record<string, number> = {};
  for (const node of sortedNodes) {
    countsByKind[node.kind] = (countsByKind[node.kind] ?? 0) + 1;
    countsByLayer[node.layer] = (countsByLayer[node.layer] ?? 0) + 1;
  }

  const snapshot: InspectorGraphSnapshot = {
    modelDigest: kb.modelDigest,
    generatedAtMs: options?.generatedAtMs ?? 0,
    packIds: [...kb.packIds],
    dimensions: buildDimensionDescriptors(sortedNodes),
    nodes: sortedNodes,
    edges: sortedEdges,
    countsByKind,
    countsByLayer
  };

  return {
    snapshot,
    nodesById,
    payloadById,
    provenanceById,
    incomingById,
    outgoingById
  };
}

/**
 * Projects a compiled symbolic knowledge base into a read-only, deterministic
 * `InspectorGraphSnapshot` suitable for multi-dimensional visual inspection.
 */
export function projectKnowledgeBaseToInspectorGraph(
  kb: CompiledKnowledgeBase,
  options?: InspectorProjectionOptions
): InspectorGraphSnapshot {
  return projectInternal(kb, options).snapshot;
}

/**
 * Retrieves full read-only detail (payload, provenance, incoming/outgoing edges) for one item
 * in a compiled knowledge base by node ID (or bare concept name). Returns `undefined` if not found.
 */
export function getInspectorItemDetail(
  kb: CompiledKnowledgeBase,
  itemId: string,
  options?: InspectorProjectionOptions
): InspectorItemDetail | undefined {
  const projected = projectInternal(kb, options);
  const resolvedId = projected.nodesById.has(itemId)
    ? itemId
    : projected.nodesById.has(conceptNodeId(itemId))
      ? conceptNodeId(itemId)
      : undefined;

  if (resolvedId === undefined) return undefined;
  const node = projected.nodesById.get(resolvedId);
  const payload = projected.payloadById.get(resolvedId);
  if (node === undefined || payload === undefined) return undefined;

  const provenance = projected.provenanceById.get(resolvedId);

  return {
    node,
    payload,
    ...(provenance !== undefined ? { provenance } : {}),
    incomingEdges: projected.incomingById.get(resolvedId) ?? [],
    outgoingEdges: projected.outgoingById.get(resolvedId) ?? []
  };
}
