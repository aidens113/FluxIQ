"use client";

import { useMemo } from "react";
import type {
  InspectorGraphEdge,
  InspectorGraphNode,
  InspectorGraphSnapshot
} from "fluxiq/connections/inspector";
import {
  NODE_SHAPE_BY_KIND,
  NODE_SHAPE_LABELS,
  buildItemHref,
  computeNumericRange,
  describeEdgeConnection,
  formatDimensionValueLabel,
  formatEdgeKindLabel,
  formatEvidenceGradeLabel,
  formatLayerLabel,
  formatNodeKindLabel,
  lookupPredicateDefinition,
  type InspectorSelection,
  type NeighborhoodDepth,
  type NeighborhoodResult
} from "../model";
import { ShapeLegendGlyph } from "./ShapeLegendGlyph";
import { SyntaxPredicateGuide } from "./SyntaxPredicateGuide";

export type DiscoveryDrawerProps = {
  readonly snapshot: InspectorGraphSnapshot;
  readonly selection: InspectorSelection;
  readonly neighborhoodDepth: NeighborhoodDepth;
  readonly neighborhood: NeighborhoodResult | null;
  readonly onChangeNeighborhoodDepth: (depth: NeighborhoodDepth) => void;
  readonly onFocusNode: (nodeId: string) => void;
  readonly onSelectEdge: (edgeId: string) => void;
  readonly onClearSelection: () => void;
};

function summarizeNodeRole(node: InspectorGraphNode, inCount: number, outCount: number): string {
  const shape = NODE_SHAPE_LABELS[NODE_SHAPE_BY_KIND[node.kind]];
  return `${formatNodeKindLabel(node.kind)} (${shape}) in ${formatLayerLabel(node.layer)} with evidence grade "${formatEvidenceGradeLabel(node.evidenceGrade)}", ${inCount} incoming and ${outCount} outgoing connection(s).`;
}

function EndpointNodeCard({
  roleLabel,
  node,
  fallbackId,
  onFocusNode
}: {
  readonly roleLabel: string;
  readonly node: InspectorGraphNode | undefined;
  readonly fallbackId: string;
  readonly onFocusNode: (nodeId: string) => void;
}) {
  const id = node?.id ?? fallbackId;
  return (
    <div className="ci-endpoint-card">
      <div className="ci-card-header">
        <span className="ci-filter-label">{roleLabel}</span>
        {node !== undefined ? (
          <span className="ci-pill">
            <ShapeLegendGlyph shape={NODE_SHAPE_BY_KIND[node.kind]} size={11} />
            {formatNodeKindLabel(node.kind)}
          </span>
        ) : null}
      </div>
      <strong>{node?.label ?? fallbackId}</strong>
      <span className="ci-mono ci-subtitle">{id}</span>
      {node !== undefined ? (
        <div className="ci-meta-row">
          <span className="ci-pill">{formatLayerLabel(node.layer)}</span>
          <span className="ci-pill">{formatEvidenceGradeLabel(node.evidenceGrade)}</span>
        </div>
      ) : null}
      <div className="ci-meta-row">
        <button type="button" className="ci-chip" onClick={() => onFocusNode(id)}>
          Focus in 3D
        </button>
        <a className="ci-inline-link" href={buildItemHref(id)}>
          Open Fact Page →
        </a>
      </div>
    </div>
  );
}

export function DiscoveryDrawer({
  snapshot,
  selection,
  neighborhoodDepth,
  neighborhood,
  onChangeNeighborhoodDepth,
  onFocusNode,
  onSelectEdge,
  onClearSelection
}: DiscoveryDrawerProps) {
  const nodesById = useMemo(
    () => new Map(snapshot.nodes.map((item) => [item.id, item])),
    [snapshot.nodes]
  );

  const selectedNode =
    selection?.kind === "node" ? nodesById.get(selection.nodeId) ?? null : null;
  const selectedEdge =
    selection?.kind === "edge"
      ? snapshot.edges.find((edge) => edge.id === selection.edgeId) ?? null
      : null;

  const landmarkNodes = useMemo(() => {
    const degreeById = new Map<string, number>();
    for (const edge of snapshot.edges) {
      degreeById.set(edge.sourceId, (degreeById.get(edge.sourceId) ?? 0) + 1);
      degreeById.set(edge.targetId, (degreeById.get(edge.targetId) ?? 0) + 1);
    }
    return [...snapshot.nodes].sort((a, b) => {
      const diff = (degreeById.get(b.id) ?? 0) - (degreeById.get(a.id) ?? 0);
      return diff !== 0 ? diff : a.id.localeCompare(b.id);
    });
  }, [snapshot.nodes, snapshot.edges]);

  if (selectedEdge !== null) {
    const described = describeEdgeConnection(snapshot, selectedEdge);
    return (
      <aside className="ci-side-card" aria-label="Edge discovery drawer">
        <div className="ci-card-header">
          <h2 className="ci-section-title">Edge Discovery</h2>
          <button type="button" className="ci-chip" onClick={onClearSelection}>
            Clear
          </button>
        </div>

        <div className="ci-meta-row">
          <span className="ci-pill ci-pill-accent">{described.relationLabel}</span>
          {selectedEdge.layer !== undefined ? (
            <span className="ci-pill">{formatLayerLabel(selectedEdge.layer)}</span>
          ) : null}
          {selectedEdge.weight !== undefined ? (
            <span className="ci-pill ci-mono">weight={selectedEdge.weight.toFixed(2)}</span>
          ) : null}
          {selectedEdge.confidence !== undefined ? (
            <span className="ci-pill ci-mono" title="Evidence-grade score; not a calibrated probability.">
              confidence={(selectedEdge.confidence * 100).toFixed(0)}%
            </span>
          ) : (
            <span className="ci-pill ci-mono" title="No evidence-grade score is available for this relationship.">
              confidence unscored
            </span>
          )}
        </div>

        <p className="ci-edge-summary" data-testid="ci-edge-plain-english">
          {described.plainEnglish}
        </p>

        <EndpointNodeCard
          roleLabel="Source Node"
          node={described.sourceNode}
          fallbackId={selectedEdge.sourceId}
          onFocusNode={onFocusNode}
        />

        <EndpointNodeCard
          roleLabel="Target Node"
          node={described.targetNode}
          fallbackId={selectedEdge.targetId}
          onFocusNode={onFocusNode}
        />

        <div className="ci-metric-box">
          <span className="ci-metric-label">Edge ID</span>
          <span className="ci-metric-value">{selectedEdge.id}</span>
        </div>

        <SyntaxPredicateGuide highlightedPredicates={[selectedEdge.kind]} compact />
      </aside>
    );
  }

  if (selectedNode !== null) {
    const incoming: InspectorGraphEdge[] =
      neighborhood?.focusNodeId === selectedNode.id
        ? [...neighborhood.incomingEdges]
        : snapshot.edges.filter((edge) => edge.targetId === selectedNode.id);
    const outgoing: InspectorGraphEdge[] =
      neighborhood?.focusNodeId === selectedNode.id
        ? [...neighborhood.outgoingEdges]
        : snapshot.edges.filter((edge) => edge.sourceId === selectedNode.id);
    const dimensionEntries = Object.entries(selectedNode.dimensions);

    return (
      <aside className="ci-side-card" aria-label="Node discovery drawer">
        <div className="ci-card-header">
          <h2 className="ci-section-title">Node Discovery</h2>
          <button type="button" className="ci-chip" onClick={onClearSelection}>
            Clear
          </button>
        </div>

        <div className="ci-title-group">
          <strong className="ci-discovery-name">{selectedNode.label}</strong>
          <span className="ci-mono ci-subtitle">{selectedNode.id}</span>
        </div>

        <div className="ci-meta-row">
          <span className="ci-pill ci-pill-accent">
            <ShapeLegendGlyph shape={NODE_SHAPE_BY_KIND[selectedNode.kind]} size={11} />
            {formatNodeKindLabel(selectedNode.kind)}
          </span>
          <span className="ci-pill">{formatLayerLabel(selectedNode.layer)}</span>
          <span className="ci-pill">{formatEvidenceGradeLabel(selectedNode.evidenceGrade)}</span>
          {selectedNode.tags?.map((tag) => (
            <span key={tag} className="ci-pill ci-mono">
              {tag}
            </span>
          ))}
        </div>

        <p className="ci-subtitle">{summarizeNodeRole(selectedNode, incoming.length, outgoing.length)}</p>
        {(() => {
          const predKey = selectedNode.label.split("(")[0]?.trim() ?? "";
          const predDef = lookupPredicateDefinition(predKey);
          return predDef !== undefined ? (
            <p className="ci-edge-summary" title={`Signature: ${predDef.signature}`}>
              <strong>{predDef.predicate}:</strong> {predDef.summary}
            </p>
          ) : null;
        })()}

        <a className="ci-link-button" href={buildItemHref(selectedNode.id)}>
          Open Full Fact Page →
        </a>

        <div className="ci-card-header">
          <span className="ci-filter-label">Neighborhood</span>
          <div className="ci-meta-row">
            {(
              [
                [0, "All"],
                [1, "1-hop"],
                [2, "2-hop"]
              ] as const
            ).map(([depth, label]) => (
              <button
                key={depth}
                type="button"
                className="ci-chip"
                data-selected={neighborhoodDepth === depth}
                aria-pressed={neighborhoodDepth === depth}
                onClick={() => onChangeNeighborhoodDepth(depth)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {neighborhood !== null && neighborhoodDepth > 0 ? (
          <p className="ci-subtitle ci-mono">
            Highlighting {neighborhood.nodeIds.size} node(s) · {neighborhood.edgeIds.size} edge(s)
          </p>
        ) : null}

        <div className="ci-metrics-bars" aria-label="Multi-dimensional metrics">
          {dimensionEntries.map(([key, value]) => {
            const isNumeric = typeof value === "number" && Number.isFinite(value);
            const range = isNumeric ? computeNumericRange(snapshot.nodes, key) : null;
            const ratio =
              isNumeric && range !== null && range.high > range.low
                ? Math.max(0, Math.min(1, (value - range.low) / (range.high - range.low)))
                : 0;
            return (
              <div key={key} className="ci-metric-bar-row">
                <div className="ci-metric-bar-head">
                  <span className="ci-metric-label">{key}</span>
                  <span className="ci-mono">{formatDimensionValueLabel(value)}</span>
                </div>
                {isNumeric ? (
                  <div className="ci-metric-track" aria-hidden="true">
                    <div
                      className="ci-metric-fill"
                      style={{ width: `${Math.max(6, Math.round(ratio * 100))}%` }}
                    />
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>

        <section className="ci-connection-section" aria-label="Incoming connections">
          <h3 className="ci-filter-label">Incoming Connections ({incoming.length})</h3>
          {incoming.length === 0 ? (
            <p className="ci-subtitle">No incoming edges in the active filter.</p>
          ) : (
            <ul className="ci-edge-list">
              {incoming.map((edge) => {
                const source = nodesById.get(edge.sourceId);
                return (
                  <li key={edge.id} className="ci-edge-row">
                    <button
                      type="button"
                      className="ci-chip"
                      title="Inspect this edge"
                      onClick={() => onSelectEdge(edge.id)}
                    >
                      {formatEdgeKindLabel(edge.kind)}
                    </button>
                    <span className="ci-pill ci-mono" title="Evidence-grade score; not a calibrated probability.">
                      {edge.confidence === undefined ? "unscored" : `${(edge.confidence * 100).toFixed(0)}%`}
                    </span>
                    <button
                      type="button"
                      className="ci-node-jump-btn"
                      onClick={() => onFocusNode(edge.sourceId)}
                    >
                      {source?.label ?? edge.sourceId}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="ci-connection-section" aria-label="Outgoing connections">
          <h3 className="ci-filter-label">Outgoing Connections ({outgoing.length})</h3>
          {outgoing.length === 0 ? (
            <p className="ci-subtitle">No outgoing edges in the active filter.</p>
          ) : (
            <ul className="ci-edge-list">
              {outgoing.map((edge) => {
                const target = nodesById.get(edge.targetId);
                return (
                  <li key={edge.id} className="ci-edge-row">
                    <button
                      type="button"
                      className="ci-chip"
                      title="Inspect this edge"
                      onClick={() => onSelectEdge(edge.id)}
                    >
                      {formatEdgeKindLabel(edge.kind)}
                    </button>
                    <span className="ci-pill ci-mono" title="Evidence-grade score; not a calibrated probability.">
                      {edge.confidence === undefined ? "unscored" : `${(edge.confidence * 100).toFixed(0)}%`}
                    </span>
                    <button
                      type="button"
                      className="ci-node-jump-btn"
                      onClick={() => onFocusNode(edge.targetId)}
                    >
                      {target?.label ?? edge.targetId}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <SyntaxPredicateGuide compact />
      </aside>
    );
  }

  return (
    <aside className="ci-side-card" aria-label="Discovery drawer">
      <div className="ci-card-header">
        <h2 className="ci-section-title">Discovery Drawer</h2>
        <span className="ci-pill ci-mono">{snapshot.nodes.length} items</span>
      </div>
      <p className="ci-subtitle">
        Click any <strong>node</strong> or <strong>edge</strong> in the 3D canvas to inspect its neighborhood and connections, or double-click a node to open its full Fact Page.
      </p>

      <div className="ci-connection-section">
        <span className="ci-filter-label">Nodes by Connectivity</span>
        <ul className="ci-edge-list ci-scroll-list">
          {landmarkNodes.map((item) => (
            <li key={item.id} className="ci-edge-row">
              <button
                type="button"
                className="ci-chip"
                onClick={() => onFocusNode(item.id)}
              >
                <ShapeLegendGlyph shape={NODE_SHAPE_BY_KIND[item.kind]} size={11} />
                Focus
              </button>
              <a className="ci-inline-link" href={buildItemHref(item.id)}>
                {item.label}
              </a>
            </li>
          ))}
        </ul>
      </div>

      <SyntaxPredicateGuide compact />
    </aside>
  );
}
