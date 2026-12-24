"use client";

import type {
  InspectorGraphEdge,
  InspectorGraphNode
} from "fluxiq/connections/inspector";
import {
  buildItemHref,
  formatDimensionValueLabel,
  formatEvidenceGradeLabel,
  formatLayerLabel,
  formatNodeKindLabel
} from "../model";

export type QuickInspectCardProps = {
  readonly node: InspectorGraphNode | null;
  readonly edges: readonly InspectorGraphEdge[];
  readonly fallbackNodes: readonly InspectorGraphNode[];
  readonly onSelectFallback: (node: InspectorGraphNode) => void;
};

export function QuickInspectCard({
  node,
  edges,
  fallbackNodes,
  onSelectFallback
}: QuickInspectCardProps) {
  if (node === null) {
    return (
      <aside className="ci-side-card" aria-label="Quick inspect">
        <h2 className="ci-section-title">Quick Inspect</h2>
        <p className="ci-subtitle">
          Hover any node in the canvas to preview its dimensions, or click any node to open its dedicated detail page.
        </p>
        <ul className="ci-edge-list">
          {fallbackNodes.slice(0, 8).map((item) => (
            <li key={item.id} className="ci-edge-row">
              <button
                type="button"
                className="ci-chip"
                onClick={() => onSelectFallback(item)}
              >
                {formatNodeKindLabel(item.kind)}
              </button>
              <a className="ci-inline-link" href={buildItemHref(item.id)}>
                {item.label}
              </a>
            </li>
          ))}
        </ul>
      </aside>
    );
  }

  const incomingCount = edges.filter((edge) => edge.targetId === node.id).length;
  const outgoingCount = edges.filter((edge) => edge.sourceId === node.id).length;
  const dimensionEntries = Object.entries(node.dimensions);

  return (
    <aside className="ci-side-card" aria-label="Quick inspect">
      <div className="ci-card-header">
        <h2 className="ci-section-title">Quick Inspect</h2>
        <span className="ci-pill ci-pill-accent">{formatNodeKindLabel(node.kind)}</span>
      </div>

      <div className="ci-title-group">
        <strong>{node.label}</strong>
        <span className="ci-mono ci-subtitle">{node.id}</span>
      </div>

      <div className="ci-meta-row">
        <span className="ci-pill">{formatLayerLabel(node.layer)}</span>
        <span className="ci-pill">{formatEvidenceGradeLabel(node.evidenceGrade)}</span>
        {node.tags?.map((tag) => (
          <span key={tag} className="ci-pill ci-mono">
            {tag}
          </span>
        ))}
      </div>

      <div className="ci-kv-grid">
        <div className="ci-metric-box">
          <span className="ci-metric-label">Incoming edges</span>
          <span className="ci-metric-value">{incomingCount}</span>
        </div>
        <div className="ci-metric-box">
          <span className="ci-metric-label">Outgoing edges</span>
          <span className="ci-metric-value">{outgoingCount}</span>
        </div>
        {dimensionEntries.map(([key, value]) => (
          <div key={key} className="ci-metric-box">
            <span className="ci-metric-label">{key}</span>
            <span className="ci-metric-value">{formatDimensionValueLabel(value)}</span>
          </div>
        ))}
      </div>

      <a className="ci-link-button" href={buildItemHref(node.id)}>
        Open Full Item Page
      </a>
    </aside>
  );
}
