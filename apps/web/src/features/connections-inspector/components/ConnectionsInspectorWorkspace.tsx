"use client";

import { useMemo, useState } from "react";
import type {
  ContrastiveProofTree,
  InspectorEdgeKind,
  InspectorGraphSnapshot,
  KnowledgeVerificationResult
} from "fluxiq/connections/inspector";
import {
  DEFAULT_PROJECTION_CONFIG,
  INITIAL_FILTER_STATE,
  applyClientGraphFilter,
  buildItemHref,
  computeNeighborhood,
  type GraphFilterState,
  type GraphViewMode,
  type InspectorSelection,
  type LabelDisplayMode,
  type NeighborhoodDepth,
  type ProjectionConfig
} from "../model";
import { DiscoveryDrawer } from "./DiscoveryDrawer";
import { FilterToolbar } from "./FilterToolbar";
import { ModelGraph3DCanvas } from "./ModelGraph3DCanvas";
import { ModelGraphCanvas } from "./ModelGraphCanvas";
import { ModelSearchBox } from "./ModelSearchBox";
import { ProofTreePanel } from "./ProofTreePanel";
import { useModelStream, type ModelStreamTotals } from "./useModelStream";
import "../styles/inspector.css";
import "../styles/graph.css";
import "../styles/glossary.css";

export type ConnectionsInspectorWorkspaceProps = {
  readonly initialSnapshot: InspectorGraphSnapshot;
  readonly proofTrees: readonly ContrastiveProofTree[];
  readonly verification: KnowledgeVerificationResult;
  readonly initialTab?: "graph" | "proofs";
  readonly initialProofId?: string;
  /** Totals of a mounted model database; when present the graph streams neighborhoods on demand. */
  readonly streaming?: ModelStreamTotals;
};

export function ConnectionsInspectorWorkspace({
  initialSnapshot: startingSnapshot,
  proofTrees,
  verification,
  initialTab = "graph",
  initialProofId,
  streaming
}: ConnectionsInspectorWorkspaceProps) {
  const stream = useModelStream(startingSnapshot, streaming !== undefined);
  const initialSnapshot = stream.graph;
  const [activeTab, setActiveTab] = useState<"graph" | "proofs">(initialTab);
  const [viewMode, setViewMode] = useState<GraphViewMode>("3d_web");
  const [filter, setFilter] = useState<GraphFilterState>(INITIAL_FILTER_STATE);
  const [projection, setProjection] = useState<ProjectionConfig>(DEFAULT_PROJECTION_CONFIG);
  const [selection, setSelection] = useState<InspectorSelection>(null);
  const [hovered2DNodeId, setHovered2DNodeId] = useState<string | null>(null);
  const [labelMode, setLabelMode] = useState<LabelDisplayMode>("smart");
  const [neighborhoodDepth, setNeighborhoodDepth] = useState<NeighborhoodDepth>(1);

  const availableEdgeKinds = useMemo<readonly InspectorEdgeKind[]>(() => {
    const kinds = new Set<InspectorEdgeKind>();
    for (const edge of initialSnapshot.edges) kinds.add(edge.kind);
    return [...kinds].sort();
  }, [initialSnapshot.edges]);

  const filteredSnapshot = useMemo(
    () => applyClientGraphFilter(initialSnapshot, filter),
    [initialSnapshot, filter]
  );

  const activeNeighborhood = useMemo(() => {
    if (selection?.kind !== "node") return null;
    const hopDepth: 1 | 2 = neighborhoodDepth === 2 ? 2 : 1;
    return computeNeighborhood(filteredSnapshot, selection.nodeId, hopDepth);
  }, [filteredSnapshot, selection, neighborhoodDepth]);

  const activeNodeIdFor2D =
    hovered2DNodeId ?? (selection?.kind === "node" ? selection.nodeId : null);

  /** Selecting a node also loads its neighborhood from the model database, when one is mounted. */
  const focusNode = (nodeId: string): void => {
    setSelection({ kind: "node", nodeId });
    void stream.expand(nodeId, neighborhoodDepth === 2 ? 2 : 1);
  };

  return (
    <main className="ci-page">
      <header className="ci-header">
        <div className="ci-title-group">
          <h1 className="ci-title">Symbolic Connections Inspector</h1>
          <p className="ci-subtitle">
            Explore layered facts, concepts, lexicon entries, rules, chunks, and contrastive proof trees in interactive 3D or multi-dimensional views.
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
          {streaming !== undefined ? (
            <ModelSearchBox
              totals={streaming}
              loadingId={stream.loadingId}
              error={stream.error}
              onSearch={stream.search}
              onOpen={(hit) => {
                if (hit.kind === "concept") {
                  focusNode(hit.id);
                } else if (typeof window !== "undefined") {
                  window.location.assign(buildItemHref(hit.id));
                }
              }}
            />
          ) : null}
          <FilterToolbar
            filter={filter}
            viewMode={viewMode}
            availableEdgeKinds={availableEdgeKinds}
            totalNodeCount={initialSnapshot.nodes.length}
            filteredNodeCount={filteredSnapshot.nodes.length}
            filteredEdgeCount={filteredSnapshot.edges.length}
            onChangeFilter={setFilter}
            onChangeViewMode={setViewMode}
            onReset={() => {
              setFilter(INITIAL_FILTER_STATE);
              setSelection(null);
            }}
          />

          <div className="ci-explorer-grid">
            {viewMode === "projection" ? (
              <ModelGraphCanvas
                snapshot={filteredSnapshot}
                viewMode={viewMode}
                projection={projection}
                hoveredNodeId={activeNodeIdFor2D}
                onChangeProjection={setProjection}
                onHoverNode={(node) => setHovered2DNodeId(node?.id ?? null)}
                onPinNode={(node) => focusNode(node.id)}
              />
            ) : (
              <ModelGraph3DCanvas
                snapshot={filteredSnapshot}
                viewMode={viewMode}
                projection={projection}
                selection={selection}
                labelMode={labelMode}
                neighborhoodDepth={neighborhoodDepth}
                neighborhood={activeNeighborhood}
                onChangeProjection={setProjection}
                onChangeLabelMode={setLabelMode}
                onChangeNeighborhoodDepth={setNeighborhoodDepth}
                onSelectNode={(node) => focusNode(node.id)}
                onSelectEdge={(edge) => setSelection({ kind: "edge", edgeId: edge.id })}
                onClearSelection={() => setSelection(null)}
              />
            )}

            <DiscoveryDrawer
              snapshot={filteredSnapshot}
              selection={selection}
              neighborhoodDepth={neighborhoodDepth}
              neighborhood={activeNeighborhood}
              onChangeNeighborhoodDepth={setNeighborhoodDepth}
              onFocusNode={(nodeId) => focusNode(nodeId)}
              onSelectEdge={(edgeId) => setSelection({ kind: "edge", edgeId })}
              onClearSelection={() => setSelection(null)}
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
