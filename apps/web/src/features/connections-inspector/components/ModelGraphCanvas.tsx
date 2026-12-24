"use client";

import { useMemo, useState } from "react";
import type {
  InspectorGraphNode,
  InspectorGraphSnapshot
} from "fluxiq/connections/inspector";
import {
  buildAvailableDimensions,
  buildItemHref,
  computeProjectionLayout,
  computeWebGraphLayout,
  formatEvidenceGradeLabel,
  formatLayerLabel,
  formatNodeKindLabel,
  type GraphViewMode,
  type ProjectionConfig
} from "../model";

export type ModelGraphCanvasProps = {
  readonly snapshot: InspectorGraphSnapshot;
  readonly viewMode: GraphViewMode;
  readonly projection: ProjectionConfig;
  readonly hoveredNodeId: string | null;
  readonly onChangeProjection: (next: ProjectionConfig) => void;
  readonly onHoverNode: (node: InspectorGraphNode | null) => void;
  readonly onPinNode: (node: InspectorGraphNode) => void;
};

const CANVAS_WIDTH = 920;
const CANVAS_HEIGHT = 520;
const ZOOM_LEVELS = [0.6, 0.8, 1, 1.25, 1.5, 2, 2.5] as const;
const DEFAULT_ZOOM_INDEX = 2;

function formatCompactLabel(text: string): string {
  const segments = text.split(".");
  return segments.length > 2 ? segments[segments.length - 1] ?? text : text;
}

export function ModelGraphCanvas({
  snapshot,
  viewMode,
  projection,
  hoveredNodeId,
  onChangeProjection,
  onHoverNode,
  onPinNode
}: ModelGraphCanvasProps) {
  const [zoomIndex, setZoomIndex] = useState(DEFAULT_ZOOM_INDEX);
  const [showEdges, setShowEdges] = useState(true);
  const [showLabels, setShowLabels] = useState(false);
  const zoom = ZOOM_LEVELS[zoomIndex] ?? 1;

  const dimensionOptions = useMemo(
    () => buildAvailableDimensions(snapshot.dimensions),
    [snapshot.dimensions]
  );

  const layout = useMemo(
    () =>
      viewMode === "projection"
        ? computeProjectionLayout(snapshot, projection, CANVAS_WIDTH, CANVAS_HEIGHT)
        : computeWebGraphLayout(snapshot, projection, CANVAS_WIDTH, CANVAS_HEIGHT),
    [snapshot, viewMode, projection]
  );

  const activePoint = useMemo(
    () => layout.nodes.find((point) => point.node.id === hoveredNodeId) ?? null,
    [layout.nodes, hoveredNodeId]
  );

  const viewBoxWidth = CANVAS_WIDTH / zoom;
  const viewBoxHeight = CANVAS_HEIGHT / zoom;
  const viewBoxX = (CANVAS_WIDTH - viewBoxWidth) / 2;
  const viewBoxY = (CANVAS_HEIGHT - viewBoxHeight) / 2;

  return (
    <section className="ci-canvas-shell" aria-label="Symbolic model graph canvas">
      <div className="ci-axis-controls">
        {viewMode === "projection" ? (
          <>
            <label className="ci-control-field">
              <span>X-Axis Dimension</span>
              <select
                aria-label="X-Axis Dimension"
                value={projection.xDimension}
                onChange={(event) =>
                  onChangeProjection({ ...projection, xDimension: event.target.value })
                }
              >
                {dimensionOptions.map((option) => (
                  <option key={option.key} value={option.key}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="ci-control-field">
              <span>Y-Axis Dimension</span>
              <select
                aria-label="Y-Axis Dimension"
                value={projection.yDimension}
                onChange={(event) =>
                  onChangeProjection({ ...projection, yDimension: event.target.value })
                }
              >
                {dimensionOptions.map((option) => (
                  <option key={option.key} value={option.key}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
          </>
        ) : null}

        <label className="ci-control-field">
          <span>Node Color Dimension</span>
          <select
            aria-label="Node Color Dimension"
            value={projection.colorDimension}
            onChange={(event) =>
              onChangeProjection({ ...projection, colorDimension: event.target.value })
            }
          >
            {dimensionOptions.map((option) => (
              <option key={option.key} value={option.key}>
                {option.label}
              </option>
            ))}
          </select>
        </label>

        <label className="ci-control-field">
          <span>Node Size Dimension</span>
          <select
            aria-label="Node Size Dimension"
            value={projection.sizeDimension}
            onChange={(event) =>
              onChangeProjection({ ...projection, sizeDimension: event.target.value })
            }
          >
            {dimensionOptions.map((option) => (
              <option key={option.key} value={option.key}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="ci-card-header">
        <div className="ci-legend-row" aria-label="Color legend">
          {layout.colorLegend.map((swatch) => (
            <span key={swatch.label} className="ci-legend-item">
              <span className="ci-legend-dot" style={{ backgroundColor: swatch.color }} />
              <span>{swatch.label}</span>
            </span>
          ))}
        </div>

        <div className="ci-meta-row">
          <button type="button" className="ci-chip" data-selected={showEdges} onClick={() => setShowEdges((prev) => !prev)}>
            {showEdges ? "Hide edges" : "Show edges"}
          </button>
          <button type="button" className="ci-chip" data-selected={showLabels} onClick={() => setShowLabels((prev) => !prev)}>
            {showLabels ? "Hide labels" : "Show labels"}
          </button>
          <button
            type="button"
            className="ci-chip"
            aria-label="Zoom out"
            onClick={() => setZoomIndex((idx) => (idx > 0 ? idx - 1 : idx))}
          >
            −
          </button>
          <button
            type="button"
            className="ci-chip"
            aria-label="Reset zoom"
            onClick={() => setZoomIndex(DEFAULT_ZOOM_INDEX)}
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            className="ci-chip"
            aria-label="Zoom in"
            onClick={() =>
              setZoomIndex((idx) => (idx + 1 < ZOOM_LEVELS.length ? idx + 1 : idx))
            }
          >
            +
          </button>
        </div>
      </div>

      <div className="ci-svg-viewport">
        {layout.nodes.length === 0 ? (
          <p className="ci-empty">No symbolic items match the active filters.</p>
        ) : (
          <svg
            className="ci-svg"
            viewBox={`${viewBoxX} ${viewBoxY} ${viewBoxWidth} ${viewBoxHeight}`}
            role="img"
            aria-label={
              viewMode === "projection"
                ? `2D projection of ${layout.xLabel} versus ${layout.yLabel}`
                : "Symbolic model web graph"
            }
          >
            <defs>
              <marker
                id="ci-arrow"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="5"
                markerHeight="5"
                orient="auto-start-reverse"
              >
                <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--edge)" />
              </marker>
            </defs>

            {viewMode === "projection" ? (
              <g aria-label="Projection axes">
                {layout.xTicks.map((tick) => (
                  <g key={`x-${tick.label}-${tick.position}`}>
                    <line
                      className="ci-canvas-gridline"
                      x1={tick.position}
                      y1={36}
                      x2={tick.position}
                      y2={CANVAS_HEIGHT - 60}
                    />
                    <text
                      className="ci-canvas-tick"
                      x={tick.position}
                      y={CANVAS_HEIGHT - 40}
                      textAnchor="middle"
                    >
                      {formatCompactLabel(tick.label)}
                    </text>
                  </g>
                ))}
                {layout.yTicks.map((tick) => (
                  <g key={`y-${tick.label}-${tick.position}`}>
                    <line
                      className="ci-canvas-gridline"
                      x1={90}
                      y1={tick.position}
                      x2={CANVAS_WIDTH - 42}
                      y2={tick.position}
                    />
                    <text
                      className="ci-canvas-tick"
                      x={82}
                      y={tick.position + 4}
                      textAnchor="end"
                    >
                      {formatCompactLabel(tick.label)}
                    </text>
                  </g>
                ))}
                <line className="ci-canvas-axis" x1={90} y1={CANVAS_HEIGHT - 60} x2={CANVAS_WIDTH - 42} y2={CANVAS_HEIGHT - 60} />
                <line className="ci-canvas-axis" x1={90} y1={36} x2={90} y2={CANVAS_HEIGHT - 60} />
                <text className="ci-canvas-axis-title" x={(90 + CANVAS_WIDTH - 42) / 2} y={CANVAS_HEIGHT - 14} textAnchor="middle">
                  {layout.xLabel}
                </text>
                <text
                  className="ci-canvas-axis-title"
                  x={18}
                  y={CANVAS_HEIGHT / 2}
                  textAnchor="middle"
                  transform={`rotate(-90 18 ${CANVAS_HEIGHT / 2})`}
                >
                  {layout.yLabel}
                </text>
              </g>
            ) : null}

            {showEdges ? (
              <g aria-label="Symbolic connections">
                {layout.edges.map((segment) => {
                  const highlighted =
                    hoveredNodeId !== null &&
                    (segment.edge.sourceId === hoveredNodeId || segment.edge.targetId === hoveredNodeId);
                  return (
                    <line
                      key={segment.edge.id}
                      className="ci-canvas-edge"
                      data-highlighted={highlighted}
                      x1={segment.x1}
                      y1={segment.y1}
                      x2={segment.x2}
                      y2={segment.y2}
                      markerEnd="url(#ci-arrow)"
                    />
                  );
                })}
              </g>
            ) : null}

            <g aria-label="Symbolic items">
              {layout.nodes.map((point) => {
                const isActive = hoveredNodeId === point.node.id;
                const shouldShowLabel =
                  showLabels ||
                  isActive ||
                  point.node.kind === "transition_rule" ||
                  point.node.kind === "method_rule";
                return (
                  <a
                    key={point.node.id}
                    href={buildItemHref(point.node.id)}
                    aria-label={`Open ${point.node.label} (${formatNodeKindLabel(point.node.kind)})`}
                    className="ci-canvas-node"
                    data-active={isActive}
                    onMouseEnter={() => {
                      onHoverNode(point.node);
                      onPinNode(point.node);
                    }}
                    onFocus={() => {
                      onHoverNode(point.node);
                      onPinNode(point.node);
                    }}
                    onMouseLeave={() => onHoverNode(null)}
                  >
                    <circle cx={point.x} cy={point.y} r={point.radius} fill={point.color} />
                    {shouldShowLabel ? (
                      <text className="ci-canvas-node-label" x={point.x + point.radius + 4} y={point.y + 3}>
                        {formatCompactLabel(point.node.label)}
                      </text>
                    ) : null}
                  </a>
                );
              })}
            </g>
          </svg>
        )}

        {activePoint !== null ? (
          <div className="ci-tooltip" role="status">
            <div className="ci-tooltip-title">{activePoint.node.label}</div>
            <div className="ci-tooltip-meta">
              {formatNodeKindLabel(activePoint.node.kind)} · {formatLayerLabel(activePoint.node.layer)} ·{" "}
              {formatEvidenceGradeLabel(activePoint.node.evidenceGrade)}
            </div>
            <div className="ci-tooltip-meta ci-mono">
              {viewMode === "projection"
                ? `${projection.xDimension}=${activePoint.xValueLabel} · ${projection.yDimension}=${activePoint.yValueLabel} · `
                : ""}
              {projection.colorDimension}={activePoint.colorValueLabel} · {projection.sizeDimension}=
              {activePoint.sizeValueLabel}
            </div>
          </div>
        ) : null}
      </div>
    </section>
  );
}
