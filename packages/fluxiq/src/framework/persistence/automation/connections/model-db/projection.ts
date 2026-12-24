import type {
  ConceptLexiconEntry,
  ConnectionRule,
  FactAtom,
  InspectorEdgeKind,
  InspectorGraphEdge,
  InspectorGraphNode,
  InspectorGraphSnapshot,
  InspectorNodeKind,
  EvidenceGrade,
  KnowledgeFact,
  KnowledgeLayer
} from "@fluxiq/contracts/connections";
import { evidenceConfidenceScore } from "@fluxiq/contracts/connections";
import { compareCodeUnits, getLayerPrecedenceWeight } from "./indexing.ts";
import {
  buildCandidateInspectorNodes,
  buildInspectorDimensionDescriptors,
  formatConceptNodeId
} from "./projection-nodes.ts";

const RELATION_EDGE_KINDS = new Set<InspectorEdgeKind>([
  "is_a",
  "part_of",
  "contains",
  "indicates",
  "negates",
  "has_property"
]);

function asRelationEdgeKind(predicate: string): InspectorEdgeKind | undefined {
  return RELATION_EDGE_KINDS.has(predicate as InspectorEdgeKind)
    ? (predicate as InspectorEdgeKind)
    : undefined;
}

function collectAtomConceptLiterals(atom: FactAtom, knownConcepts: ReadonlySet<string>): string[] {
  const matched: string[] = [];
  if (knownConcepts.has(atom.predicate)) matched.push(atom.predicate);
  for (const arg of atom.args) {
    if (arg.kind === "literal" && typeof arg.value === "string" && knownConcepts.has(arg.value)) {
      matched.push(arg.value);
    }
  }
  return matched;
}

export interface ProjectSubgraphInput {
  readonly modelDigest: string;
  readonly packIds: readonly string[];
  readonly facts: readonly KnowledgeFact[];
  readonly lexicon: readonly ConceptLexiconEntry[];
  readonly rules: readonly ConnectionRule[];
  readonly priorityNodeIds?: readonly string[];
  readonly maxNodes: number;
  readonly kinds?: readonly InspectorNodeKind[];
  readonly layers?: readonly KnowledgeLayer[];
}

function selectBoundedNodes(
  nodesById: ReadonlyMap<string, InspectorGraphNode>,
  maxNodes: number,
  priorityIds?: readonly string[]
): InspectorGraphNode[] {
  const limit = Math.max(0, Math.floor(maxNodes));
  if (nodesById.size <= limit) {
    return [...nodesById.values()];
  }

  const selected = new Map<string, InspectorGraphNode>();
  for (const id of priorityIds ?? []) {
    if (selected.size >= limit) break;
    const node = nodesById.get(id);
    if (node !== undefined) selected.set(id, node);
  }

  const remaining = [...nodesById.values()]
    .filter((node) => !selected.has(node.id))
    .sort((left, right) => {
      const layerDiff = getLayerPrecedenceWeight(right.layer) - getLayerPrecedenceWeight(left.layer);
      if (layerDiff !== 0) return layerDiff;
      return compareCodeUnits(left.id, right.id);
    });

  for (const node of remaining) {
    if (selected.size >= limit) break;
    selected.set(node.id, node);
  }

  return [...selected.values()];
}

function finalizeSnapshot(
  modelDigest: string,
  packIds: readonly string[],
  nodes: InspectorGraphNode[],
  edges: InspectorGraphEdge[]
): InspectorGraphSnapshot {
  const countsByKind: Record<string, number> = {};
  const countsByLayer: Record<string, number> = {};
  for (const node of nodes) {
    countsByKind[node.kind] = (countsByKind[node.kind] ?? 0) + 1;
    countsByLayer[node.layer] = (countsByLayer[node.layer] ?? 0) + 1;
  }
  return {
    modelDigest,
    generatedAtMs: Date.now(),
    packIds: [...packIds],
    dimensions: buildInspectorDimensionDescriptors(nodes),
    nodes,
    edges,
    countsByKind,
    countsByLayer
  };
}

/** Projects a slice of facts, lexicon entries, and rules into a bounded `InspectorGraphSnapshot`. */
export function projectSliceToInspectorSnapshot(
  input: ProjectSubgraphInput
): InspectorGraphSnapshot {
  const allNodes = buildCandidateInspectorNodes({
    facts: input.facts,
    lexicon: input.lexicon,
    rules: input.rules,
    ...(input.kinds !== undefined ? { kinds: input.kinds } : {}),
    ...(input.layers !== undefined ? { layers: input.layers } : {})
  });

  const boundedNodes = selectBoundedNodes(allNodes, input.maxNodes, input.priorityNodeIds);
  const keptNodeIds = new Set(boundedNodes.map((node) => node.id));
  const keptConcepts = new Set<string>();
  for (const node of boundedNodes) {
    if (node.kind === "concept") keptConcepts.add(node.label);
  }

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
    if (!keptNodeIds.has(sourceId) || !keptNodeIds.has(targetId)) return;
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

  for (const fact of input.facts) {
    const relationKind = asRelationEdgeKind(fact.predicate);
    const left = fact.args[0];
    const right = fact.args[1];
    if (
      relationKind !== undefined &&
      left?.kind === "literal" &&
      typeof left.value === "string" &&
      right?.kind === "literal" &&
      typeof right.value === "string"
    ) {
      const leftId = formatConceptNodeId(left.value);
      const rightId = formatConceptNodeId(right.value);
      addEdge(leftId, rightId, relationKind, fact.layer, fact.predicate, undefined, fact.evidenceGrade);
      addEdge(fact.id, leftId, "asserts", fact.layer, fact.predicate, undefined, fact.evidenceGrade);
    }
  }

  for (const entry of input.lexicon) {
    addEdge(
      entry.id,
      formatConceptNodeId(entry.concept),
      "grounds_concept",
      entry.layer,
      entry.polarity,
      entry.matchWeight,
      entry.evidenceGrade
    );
    for (const neg of entry.negatesConcepts ?? []) {
      addEdge(entry.id, formatConceptNodeId(neg), "negates", entry.layer, undefined, undefined, entry.evidenceGrade);
    }
  }

  for (const rule of input.rules) {
    for (const clause of rule.when) {
      for (const concept of collectAtomConceptLiterals(clause.atom, keptConcepts)) {
        addEdge(rule.id, formatConceptNodeId(concept), "depends_on", rule.layer, clause.atom.predicate, undefined, rule.evidenceGrade);
      }
    }
    if (rule.kind === "fact") {
      for (const concept of collectAtomConceptLiterals(rule.assert, keptConcepts)) {
        addEdge(rule.id, formatConceptNodeId(concept), "asserts", rule.layer, rule.assert.predicate, undefined, rule.evidenceGrade);
      }
    } else if (rule.kind === "transition") {
      for (const expectation of rule.expect) {
        if (expectation.kind === "fact") {
          for (const concept of collectAtomConceptLiterals(expectation.atom, keptConcepts)) {
            addEdge(rule.id, formatConceptNodeId(concept), "asserts", rule.layer, expectation.atom.predicate, undefined, rule.evidenceGrade);
          }
        }
      }
    } else {
      for (const step of rule.steps) {
        if (step.kind === "action" && step.ruleId !== undefined) {
          addEdge(rule.id, step.ruleId, "decomposes_into", rule.layer, step.action.action, undefined, rule.evidenceGrade);
        } else if (step.kind === "subgoal") {
          for (const concept of collectAtomConceptLiterals(step.goal, keptConcepts)) {
            addEdge(rule.id, formatConceptNodeId(concept), "decomposes_into", rule.layer, step.goal.predicate, undefined, rule.evidenceGrade);
          }
        }
      }
      for (const sourceRuleId of rule.lineage.derivedFromRules) {
        addEdge(rule.id, sourceRuleId, "derived_from", rule.layer, undefined, undefined, rule.evidenceGrade);
      }
    }
  }

  const sortedNodes = [...boundedNodes].sort((left, right) => compareCodeUnits(left.id, right.id));
  const sortedEdges = [...edgesByKey.values()].sort((left, right) => compareCodeUnits(left.id, right.id));
  return finalizeSnapshot(input.modelDigest, input.packIds, sortedNodes, sortedEdges);
}

/** Merges multiple layer snapshots in precedence order (`L3 > L2.5 > L2 > L1`) within `maxNodes`. */
export function mergeInspectorSnapshots(input: {
  readonly snapshots: readonly InspectorGraphSnapshot[];
  readonly maxNodes: number;
  readonly combinedDigest: string;
  readonly packIds: readonly string[];
  readonly priorityNodeIds?: readonly string[];
}): InspectorGraphSnapshot {
  const nodesById = new Map<string, InspectorGraphNode>();
  const edgesById = new Map<string, InspectorGraphEdge>();

  for (const snapshot of input.snapshots) {
    for (const node of snapshot.nodes) {
      const existing = nodesById.get(node.id);
      if (
        existing === undefined ||
        getLayerPrecedenceWeight(node.layer) > getLayerPrecedenceWeight(existing.layer)
      ) {
        nodesById.set(node.id, node);
      }
    }
    for (const edge of snapshot.edges) {
      if (!edgesById.has(edge.id)) {
        edgesById.set(edge.id, edge);
      }
    }
  }

  const keptNodes = selectBoundedNodes(nodesById, input.maxNodes, input.priorityNodeIds).sort(
    (left, right) => compareCodeUnits(left.id, right.id)
  );
  const keptIds = new Set(keptNodes.map((node) => node.id));
  const keptEdges = [...edgesById.values()]
    .filter((edge) => keptIds.has(edge.sourceId) && keptIds.has(edge.targetId))
    .sort((left, right) => compareCodeUnits(left.id, right.id));

  return finalizeSnapshot(input.combinedDigest, input.packIds, keptNodes, keptEdges);
}
