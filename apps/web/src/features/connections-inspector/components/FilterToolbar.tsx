"use client";

import type {
  EvidenceGrade,
  InspectorEdgeKind,
  InspectorNodeKind,
  KnowledgeLayer
} from "fluxiq/connections/inspector";
import {
  EDGE_KIND_ORDER,
  EVIDENCE_GRADE_ORDER,
  LAYER_ORDER,
  NODE_KIND_ORDER,
  formatEdgeKindLabel,
  formatEvidenceGradeLabel,
  formatLayerLabel,
  formatNodeKindLabel,
  type GraphFilterState,
  type GraphViewMode
} from "../model";

export type FilterToolbarProps = {
  readonly filter: GraphFilterState;
  readonly viewMode: GraphViewMode;
  readonly availableEdgeKinds: readonly InspectorEdgeKind[];
  readonly totalNodeCount: number;
  readonly filteredNodeCount: number;
  readonly filteredEdgeCount: number;
  readonly onChangeFilter: (next: GraphFilterState) => void;
  readonly onChangeViewMode: (mode: GraphViewMode) => void;
  readonly onReset: () => void;
};

function toggleArrayItem<T extends string>(items: readonly T[], value: T): readonly T[] {
  return items.includes(value) ? items.filter((item) => item !== value) : [...items, value];
}

export function FilterToolbar({
  filter,
  viewMode,
  availableEdgeKinds,
  totalNodeCount,
  filteredNodeCount,
  filteredEdgeCount,
  onChangeFilter,
  onChangeViewMode,
  onReset
}: FilterToolbarProps) {
  const edgeKindsToShow =
    availableEdgeKinds.length > 0 ? availableEdgeKinds : EDGE_KIND_ORDER;

  return (
    <section className="ci-toolbar" aria-label="Symbolic model filters">
      <div className="ci-toolbar-top">
        <input
          type="search"
          className="ci-search-input"
          aria-label="Search symbolic items"
          placeholder="Search facts, concepts, rules, tags, or IDs..."
          value={filter.search}
          onChange={(event) =>
            onChangeFilter({ ...filter, search: event.target.value })
          }
        />

        <div className="ci-tabs" role="tablist" aria-label="Graph view mode">
          <button
            type="button"
            role="tab"
            className="ci-tab"
            aria-selected={viewMode === "3d_web"}
            data-active={viewMode === "3d_web"}
            onClick={() => onChangeViewMode("3d_web")}
          >
            3D Constellation
          </button>
          <button
            type="button"
            role="tab"
            className="ci-tab"
            aria-selected={viewMode === "3d_axes"}
            data-active={viewMode === "3d_axes"}
            onClick={() => onChangeViewMode("3d_axes")}
          >
            3D Dimension Cube
          </button>
          <button
            type="button"
            role="tab"
            className="ci-tab"
            aria-selected={viewMode === "projection"}
            data-active={viewMode === "projection"}
            onClick={() => onChangeViewMode("projection")}
          >
            2D Dimension Projection
          </button>
        </div>

        <input
          type="number"
          min={0}
          className="ci-number-input"
          aria-label="Minimum support count"
          placeholder="Min support"
          value={filter.minSupportCount}
          onChange={(event) =>
            onChangeFilter({ ...filter, minSupportCount: event.target.value })
          }
        />

        <input
          type="number"
          min={0}
          className="ci-number-input"
          aria-label="Maximum counterexamples"
          placeholder="Max counterex."
          value={filter.maxCounterexamples}
          onChange={(event) =>
            onChangeFilter({ ...filter, maxCounterexamples: event.target.value })
          }
        />

        <button type="button" onClick={onReset}>
          Reset filters
        </button>

        <span className="ci-pill ci-mono" data-testid="ci-filter-counts">
          {filteredNodeCount}/{totalNodeCount} nodes · {filteredEdgeCount} edges
        </span>
      </div>

      <div className="ci-filter-group" aria-label="Filter by layer">
        <span className="ci-filter-label">Layer</span>
        {LAYER_ORDER.map((layer: KnowledgeLayer) => {
          const selected = filter.layers.includes(layer);
          return (
            <button
              key={layer}
              type="button"
              className="ci-chip"
              data-selected={selected}
              aria-pressed={selected}
              onClick={() =>
                onChangeFilter({
                  ...filter,
                  layers: toggleArrayItem(filter.layers, layer)
                })
              }
            >
              {formatLayerLabel(layer)}
            </button>
          );
        })}
      </div>

      <div className="ci-filter-group" aria-label="Filter by item kind">
        <span className="ci-filter-label">Kind</span>
        {NODE_KIND_ORDER.map((kind: InspectorNodeKind) => {
          const selected = filter.kinds.includes(kind);
          return (
            <button
              key={kind}
              type="button"
              className="ci-chip"
              data-selected={selected}
              aria-pressed={selected}
              onClick={() =>
                onChangeFilter({
                  ...filter,
                  kinds: toggleArrayItem(filter.kinds, kind)
                })
              }
            >
              {formatNodeKindLabel(kind)}
            </button>
          );
        })}
      </div>

      <div className="ci-filter-group" aria-label="Filter by evidence grade">
        <span className="ci-filter-label">Grade</span>
        {EVIDENCE_GRADE_ORDER.map((grade: EvidenceGrade) => {
          const selected = filter.grades.includes(grade);
          return (
            <button
              key={grade}
              type="button"
              className="ci-chip"
              data-selected={selected}
              aria-pressed={selected}
              onClick={() =>
                onChangeFilter({
                  ...filter,
                  grades: toggleArrayItem(filter.grades, grade)
                })
              }
            >
              {formatEvidenceGradeLabel(grade)}
            </button>
          );
        })}
      </div>

      <div className="ci-filter-group" aria-label="Filter by edge kind">
        <span className="ci-filter-label">Edges</span>
        {edgeKindsToShow.map((edgeKind) => {
          const selected = filter.edgeKinds.includes(edgeKind);
          return (
            <button
              key={edgeKind}
              type="button"
              className="ci-chip"
              data-selected={selected}
              aria-pressed={selected}
              onClick={() =>
                onChangeFilter({
                  ...filter,
                  edgeKinds: toggleArrayItem(filter.edgeKinds, edgeKind)
                })
              }
            >
              {formatEdgeKindLabel(edgeKind)}
            </button>
          );
        })}
      </div>
    </section>
  );
}
