"use client";

import { useMemo, useState } from "react";
import type {
  ContrastiveProofTree,
  InspectorEdgeKind,
  InspectorGraphNode,
  InspectorGraphSnapshot,
  KnowledgeVerificationResult
} from "fluxiq/connections/inspector";
import {
  DEFAULT_PROJECTION_CONFIG,
  INITIAL_FILTER_STATE,
  applyClientGraphFilter,
  type GraphFilterState,
  type GraphViewMode,
  type ProjectionConfig
} from "../model";
import { FilterToolbar } from "./FilterToolbar";
import { ModelGraphCanvas } from "./ModelGraphCanvas";
import { ProofTreePanel } from "./ProofTreePanel";
import { QuickInspectCard } from "./QuickInspectCard";
import "../styles/inspector.css";

export type ConnectionsInspectorWorkspaceProps = {
  readonly initialSnapshot: InspectorGraphSnapshot;
  readonly proofTrees: readonly ContrastiveProofTree[];
  readonly verification: KnowledgeVerificationResult;
  readonly initialTab?: "graph" | "proofs";
  readonly initialProofId?: string;
};

export function ConnectionsInspectorWorkspace({
  initialSnapshot,
  proofTrees,
  verification,
  initialTab = "graph",
  initialProofId
}: ConnectionsInspectorWorkspaceProps) {
  const [activeTab, setActiveTab] = useState<"graph" | "proofs">(initialTab);
  const [viewMode, setViewMode] = useState<GraphViewMode>("web");
  const [filter, setFilter] = useState<GraphFilterState>(INITIAL_FILTER_STATE);
  const [projection, setProjection] = useState<ProjectionConfig>(DEFAULT_PROJECTION_CONFIG);
  const [hoveredNode, setHoveredNode] = useState<InspectorGraphNode | null>(null);
  const [pinnedNode, setPinnedNode] = useState<InspectorGraphNode | null>(null);

  const availableEdgeKinds = useMemo<readonly InspectorEdgeKind[]>(() => {
    const kinds = new Set<InspectorEdgeKind>();
    for (const edge of initialSnapshot.edges) kinds.add(edge.kind);
    return [...kinds].sort();
  }, [initialSnapshot.edges]);

  const filteredSnapshot = useMemo(
    () => applyClientGraphFilter(initialSnapshot, filter),
    [initialSnapshot, filter]
  );

  const inspectedNode = hoveredNode ?? pinnedNode;

  return (
    <main className="ci-page">
      <header className="ci-header">
        <div className="ci-title-group">
          <h1 className="ci-title">Symbolic Connections Inspector</h1>
          <p className="ci-subtitle">
            Explore layered facts, concepts, lexicon entries, rules, chunks, and contrastive proof trees in any dimensions.
          </p>
          <div className="ci-meta-row">
            <span className="ci-pill ci-mono">
              digest={initialSnapshot.modelDigest.slice(0, 14)}
            </span>
            {initialSnapshot.packIds.map((packId) => (
              <span key={packId} className="ci-pill ci-mono">
                {packId}
              </span>
            ))}
            <span
              className={
                verification.ok ? "ci-pill ci-pill-success" : "ci-pill ci-pill-danger"
              }
            >
              {verification.ok
                ? "Static Verifier: Passed"
                : `Static Verifier: ${verification.issues.length} issue(s)`}
            </span>
          </div>
        </div>

        <div className="ci-tabs" role="tablist" aria-label="Inspector sections">
          <button
            type="button"
            role="tab"
            className="ci-tab"
            aria-selected={activeTab === "graph"}
            data-active={activeTab === "graph"}
            onClick={() => setActiveTab("graph")}
          >
            Model Graph &amp; Dimensions ({initialSnapshot.nodes.length})
          </button>
          <button
            type="button"
            role="tab"
            className="ci-tab"
            aria-selected={activeTab === "proofs"}
            data-active={activeTab === "proofs"}
            onClick={() => setActiveTab("proofs")}
          >
            Contrastive Proof Trees ({proofTrees.length})
          </button>
        </div>
      </header>

      {activeTab === "graph" ? (
        <>
          <FilterToolbar
            filter={filter}
            viewMode={viewMode}
            availableEdgeKinds={availableEdgeKinds}
            totalNodeCount={initialSnapshot.nodes.length}
            filteredNodeCount={filteredSnapshot.nodes.length}
            filteredEdgeCount={filteredSnapshot.edges.length}
            onChangeFilter={setFilter}
            onChangeViewMode={setViewMode}
            onReset={() => setFilter(INITIAL_FILTER_STATE)}
          />

          <div className="ci-explorer-grid">
            <ModelGraphCanvas
              snapshot={filteredSnapshot}
              viewMode={viewMode}
              projection={projection}
              hoveredNodeId={hoveredNode?.id ?? pinnedNode?.id ?? null}
              onChangeProjection={setProjection}
              onHoverNode={setHoveredNode}
              onPinNode={setPinnedNode}
            />

            <QuickInspectCard
              node={inspectedNode}
              edges={filteredSnapshot.edges}
              fallbackNodes={filteredSnapshot.nodes}
              onSelectFallback={(node) => setPinnedNode(node)}
            />
          </div>
        </>
      ) : (
        <ProofTreePanel
          proofTrees={proofTrees}
          {...(initialProofId !== undefined ? { initialProofId } : {})}
        />
      )}
    </main>
  );
}
