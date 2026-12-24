import type {
  ContrastiveProofTree,
  DerivationStep,
  InspectorGraphNode,
  InspectorItemDetail,
  InspectorItemPayload
} from "@fluxiq/contracts/connections";
import {
  getInspectorItemDetail,
  projectKnowledgeBaseToInspectorGraph,
  verifyKnowledgeBase
} from "../knowledge-base/index.ts";
import { enrichInspectorGraphSnapshot, filterInspectorGraphSnapshot } from "./filter.ts";
import type {
  ConnectionsInspectorService,
  ConnectionsInspectorServiceOptions,
  InspectorGraphFilter,
  InspectorItemDetailResponse,
  InspectorProofOccurrence
} from "./types.ts";

function extractPayloadEntityIds(nodeId: string, payload: InspectorItemPayload): Set<string> {
  const ids = new Set<string>([nodeId]);
  if (payload.kind === "fact") ids.add(payload.fact.id);
  else if (payload.kind === "concept") ids.add(payload.concept);
  else if (payload.kind === "lexicon") ids.add(payload.entry.id);
  else ids.add(payload.rule.id);
  return ids;
}

function hasDerivationSource(steps: readonly DerivationStep[], candidateIds: ReadonlySet<string>): boolean {
  for (const step of steps) {
    if (candidateIds.has(step.sourceId)) return true;
    if (step.children !== undefined && hasDerivationSource(step.children, candidateIds)) {
      return true;
    }
  }
  return false;
}

function collectProofOccurrences(
  candidateIds: ReadonlySet<string>,
  proofTrees: readonly ContrastiveProofTree[]
): InspectorProofOccurrence[] {
  const occurrences: InspectorProofOccurrence[] = [];

  for (const tree of proofTrees) {
    const winnerRuleId = tree.winner?.ruleId;
    const winnerTotalScore = tree.winner?.scoreBreakdown.totalScore ?? tree.scoreBreakdown?.totalScore;

    if (tree.winner !== undefined && candidateIds.has(tree.winner.ruleId)) {
      occurrences.push({
        proofTreeId: tree.id,
        snapshotId: tree.snapshotId,
        stepIndex: tree.stepIndex,
        decidedAtMs: tree.decidedAtMs,
        ...(tree.goalId !== undefined ? { goalId: tree.goalId } : {}),
        role: "winner",
        winnerRuleId: tree.winner.ruleId,
        winnerTotalScore: tree.winner.scoreBreakdown.totalScore,
        scoreBreakdown: tree.winner.scoreBreakdown
      });
    }

    for (const runnerUp of tree.runnerUps) {
      if (!candidateIds.has(runnerUp.ruleId)) continue;
      occurrences.push({
        proofTreeId: tree.id,
        snapshotId: tree.snapshotId,
        stepIndex: tree.stepIndex,
        decidedAtMs: tree.decidedAtMs,
        ...(tree.goalId !== undefined ? { goalId: tree.goalId } : {}),
        role: "runner_up",
        ...(winnerRuleId !== undefined ? { winnerRuleId } : {}),
        ...(winnerTotalScore !== undefined ? { winnerTotalScore } : {}),
        runnerUpReason: runnerUp.reason,
        ...(runnerUp.scoreBreakdown !== undefined ? { scoreBreakdown: runnerUp.scoreBreakdown } : {}),
        ...(runnerUp.detail !== undefined ? { detail: runnerUp.detail } : {})
      });
    }

    if (hasDerivationSource(tree.derivation, candidateIds)) {
      occurrences.push({
        proofTreeId: tree.id,
        snapshotId: tree.snapshotId,
        stepIndex: tree.stepIndex,
        decidedAtMs: tree.decidedAtMs,
        ...(tree.goalId !== undefined ? { goalId: tree.goalId } : {}),
        role: "derivation",
        ...(winnerRuleId !== undefined ? { winnerRuleId } : {}),
        ...(winnerTotalScore !== undefined ? { winnerTotalScore } : {})
      });
    }
  }

  return occurrences;
}

/**
 * Creates a read-only Connections Inspector query service over a compiled symbolic
 * knowledge base and optional recorded contrastive proof trees.
 */
export function createConnectionsInspectorService(
  options: ConnectionsInspectorServiceOptions
): ConnectionsInspectorService {
  const projectionOptions =
    options.generatedAtMs !== undefined ? { generatedAtMs: options.generatedAtMs } : undefined;
  const baseSnapshot = enrichInspectorGraphSnapshot(
    projectKnowledgeBaseToInspectorGraph(options.kb, projectionOptions)
  );
  const nodesById = new Map<string, InspectorGraphNode>(
    baseSnapshot.nodes.map((node) => [node.id, node])
  );
  const proofTrees: readonly ContrastiveProofTree[] = Object.freeze([...(options.proofTrees ?? [])]);
  const verification = verifyKnowledgeBase(options.kb.packs);

  return {
    getGraphSnapshot(filter?: InspectorGraphFilter) {
      return filterInspectorGraphSnapshot(baseSnapshot, filter);
    },

    getItemDetail(itemId: string): InspectorItemDetailResponse | undefined {
      const rawDetail = getInspectorItemDetail(options.kb, itemId, projectionOptions);
      if (rawDetail === undefined) return undefined;

      const enrichedNode = nodesById.get(rawDetail.node.id) ?? rawDetail.node;
      const candidateIds = extractPayloadEntityIds(enrichedNode.id, rawDetail.payload);
      const proofOccurrences = collectProofOccurrences(candidateIds, proofTrees);
      const relatedProofTreeIds = [...new Set(proofOccurrences.map((occ) => occ.proofTreeId))];

      const detail: InspectorItemDetail = {
        ...rawDetail,
        node: enrichedNode,
        ...(relatedProofTreeIds.length > 0 ? { relatedProofTreeIds } : {})
      };

      const relatedIds = new Set<string>();
      for (const edge of detail.incomingEdges) relatedIds.add(edge.sourceId);
      for (const edge of detail.outgoingEdges) relatedIds.add(edge.targetId);
      relatedIds.delete(enrichedNode.id);

      const relatedNodes: InspectorGraphNode[] = [];
      for (const relatedId of relatedIds) {
        const related = nodesById.get(relatedId);
        if (related !== undefined) relatedNodes.push(related);
      }

      const itemIssues = verification.issues.filter(
        (issue) =>
          (issue.ruleId !== undefined && candidateIds.has(issue.ruleId)) ||
          (issue.relatedRuleId !== undefined && candidateIds.has(issue.relatedRuleId))
      );

      return {
        detail,
        proofOccurrences,
        relatedNodes,
        verificationStatus: {
          ok: verification.ok && itemIssues.length === 0,
          itemIssues,
          totalModelIssues: verification.issues.length
        }
      };
    },

    listProofTrees() {
      return proofTrees;
    },

    getVerificationSummary() {
      return verification;
    }
  };
}
