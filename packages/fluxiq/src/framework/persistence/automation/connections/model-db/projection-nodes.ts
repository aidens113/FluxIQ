import {
  EVIDENCE_GRADES,
  KNOWLEDGE_LAYERS,
  type ConceptLexiconEntry,
  type ConnectionRule,
  type EvidenceGrade,
  type FactAtom,
  type InspectorDimensionDescriptor,
  type InspectorDimensionValue,
  type InspectorGraphNode,
  type InspectorNodeKind,
  type KnowledgeFact,
  type KnowledgeLayer,
  type RuleProvenance
} from "@fluxiq/contracts/connections";
import { getLayerPrecedenceWeight } from "./indexing.ts";

/** Canonical node identifier for a concept node in `InspectorGraphSnapshot`. */
export function formatConceptNodeId(concept: string): string {
  return `concept:${concept}`;
}

/** Formats a `KnowledgeFact` label consistently with the knowledge-base inspector. */
export function formatFactNodeLabel(predicate: string, args: FactAtom["args"]): string {
  const rendered = args.map((arg) => {
    if (arg.kind === "literal") return String(arg.value);
    if (arg.kind === "nodeId") return arg.nodeId;
    return `?${arg.name}`;
  });
  return `${predicate}(${rendered.join(", ")})`;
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

/** Builds standard multi-dimensional descriptor metadata for an `InspectorGraphSnapshot`. */
export function buildInspectorDimensionDescriptors(
  nodes: readonly InspectorGraphNode[]
): InspectorDimensionDescriptor[] {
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
      ...buildNumericBounds(nodes, "supportCount"),
      filterable: true,
      sortable: true
    },
    {
      key: "distinctContextCount",
      label: "Distinct Contexts",
      description: "Count of distinct environments or scopes corroborating a rule.",
      valueType: "numeric",
      ...buildNumericBounds(nodes, "distinctContextCount"),
      filterable: true,
      sortable: true
    },
    {
      key: "specificity",
      label: "Specificity",
      description: "Bound constraint specificity score for rule ranking.",
      valueType: "numeric",
      ...buildNumericBounds(nodes, "specificity"),
      filterable: true,
      sortable: true
    },
    {
      key: "logicalCounterexampleCount",
      label: "Logical Counterexamples",
      description: "Count of logical refutations (strictly separate from transport faults).",
      valueType: "numeric",
      ...buildNumericBounds(nodes, "logicalCounterexampleCount"),
      filterable: true,
      sortable: true
    },
    {
      key: "recencyMs",
      label: "Recency",
      description: "Timestamp in milliseconds of the most recent supporting update.",
      valueType: "timestamp_ms",
      ...buildNumericBounds(nodes, "recencyMs"),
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
  extra: Record<string, InspectorDimensionValue>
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
    ...extra
  };
}

/** Projects candidate concepts, facts, lexicon entries, and rules into `InspectorGraphNode`s. */
export function buildCandidateInspectorNodes(input: {
  readonly facts: readonly KnowledgeFact[];
  readonly lexicon: readonly ConceptLexiconEntry[];
  readonly rules: readonly ConnectionRule[];
  readonly kinds?: readonly InspectorNodeKind[];
  readonly layers?: readonly KnowledgeLayer[];
}): Map<string, InspectorGraphNode> {
  const allowedKinds = input.kinds !== undefined ? new Set<InspectorNodeKind>(input.kinds) : undefined;
  const allowedLayers = input.layers !== undefined ? new Set<KnowledgeLayer>(input.layers) : undefined;

  const conceptMeta = new Map<
    string,
    { layer: KnowledgeLayer; evidenceGrade: EvidenceGrade; factCount: number; lexCount: number }
  >();

  function touchConcept(
    concept: string,
    layer: KnowledgeLayer,
    evidenceGrade: EvidenceGrade,
    isFact: boolean
  ): void {
    const existing = conceptMeta.get(concept);
    if (existing === undefined) {
      conceptMeta.set(concept, {
        layer,
        evidenceGrade,
        factCount: isFact ? 1 : 0,
        lexCount: isFact ? 0 : 1
      });
      return;
    }
    if (getLayerPrecedenceWeight(layer) > getLayerPrecedenceWeight(existing.layer)) {
      existing.layer = layer;
      existing.evidenceGrade = evidenceGrade;
    }
    if (isFact) existing.factCount += 1;
    else existing.lexCount += 1;
  }

  for (const fact of input.facts) {
    const left = fact.args[0];
    const right = fact.args[1];
    if (left?.kind === "literal" && typeof left.value === "string") {
      touchConcept(left.value, fact.layer, fact.evidenceGrade, true);
    }
    if (right?.kind === "literal" && typeof right.value === "string") {
      touchConcept(right.value, fact.layer, fact.evidenceGrade, true);
    }
  }
  for (const entry of input.lexicon) {
    touchConcept(entry.concept, entry.layer, entry.evidenceGrade, false);
    for (const neg of entry.negatesConcepts ?? []) {
      touchConcept(neg, entry.layer, entry.evidenceGrade, false);
    }
  }

  const allNodes = new Map<string, InspectorGraphNode>();
  function putNode(node: InspectorGraphNode): void {
    if (allowedKinds !== undefined && !allowedKinds.has(node.kind)) return;
    if (allowedLayers !== undefined && !allowedLayers.has(node.layer)) return;
    const existing = allNodes.get(node.id);
    if (
      existing === undefined ||
      getLayerPrecedenceWeight(node.layer) > getLayerPrecedenceWeight(existing.layer)
    ) {
      allNodes.set(node.id, node);
    }
  }

  for (const [concept, meta] of conceptMeta.entries()) {
    putNode({
      id: formatConceptNodeId(concept),
      kind: "concept",
      label: concept,
      layer: meta.layer,
      evidenceGrade: meta.evidenceGrade,
      dimensions: {
        layer: meta.layer,
        evidenceGrade: meta.evidenceGrade,
        relatedFactCount: meta.factCount,
        lexiconEntryCount: meta.lexCount
      }
    });
  }

  for (const fact of input.facts) {
    putNode({
      id: fact.id,
      kind: "fact",
      label: formatFactNodeLabel(fact.predicate, fact.args),
      layer: fact.layer,
      evidenceGrade: fact.evidenceGrade,
      dimensions: {
        layer: fact.layer,
        evidenceGrade: fact.evidenceGrade,
        predicate: fact.predicate
      },
      ...(fact.source !== undefined ? { tags: [fact.source] } : {})
    });
  }

  for (const entry of input.lexicon) {
    putNode({
      id: entry.id,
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
  }

  for (const rule of input.rules) {
    if (rule.kind === "fact") {
      putNode({
        id: rule.id,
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
    } else if (rule.kind === "transition") {
      putNode({
        id: rule.id,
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
    } else {
      putNode({
        id: rule.id,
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
    }
  }

  return allNodes;
}
