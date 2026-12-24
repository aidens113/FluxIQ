import type {
  DimensionOption,
  LabelDisplayMode,
  NeighborhoodDepth,
  ProjectionConfig
} from "../model";

export type Graph3DControlsBarProps = {
  readonly viewMode: "3d_web" | "3d_axes";
  readonly projection: ProjectionConfig;
  readonly dimensionOptions: readonly DimensionOption[];
  readonly labelMode: LabelDisplayMode;
  readonly neighborhoodDepth: NeighborhoodDepth;
  readonly showEdges: boolean;
  readonly autoOrbit: boolean;
  readonly onChangeProjection: (next: ProjectionConfig) => void;
  readonly onChangeLabelMode: (mode: LabelDisplayMode) => void;
  readonly onChangeNeighborhoodDepth: (depth: NeighborhoodDepth) => void;
  readonly onToggleEdges: () => void;
  readonly onToggleAutoOrbit: () => void;
  readonly onResetCamera: () => void;
  readonly onZoomOut: () => void;
  readonly onZoomIn: () => void;
};

export function Graph3DControlsBar({
  viewMode,
  projection,
  dimensionOptions,
  labelMode,
  neighborhoodDepth,
  showEdges,
  autoOrbit,
  onChangeProjection,
  onChangeLabelMode,
  onChangeNeighborhoodDepth,
  onToggleEdges,
  onToggleAutoOrbit,
  onResetCamera,
  onZoomOut,
  onZoomIn
}: Graph3DControlsBarProps) {
  return (
    <>
      <div className="ci-axis-controls">
        {viewMode === "3d_axes" ? (
          <>
            <label className="ci-control-field">
              <span>X-Axis Dimension</span>
              <select
                aria-label="X-Axis Dimension"
                value={projection.xDimension}
                onChange={(e) => onChangeProjection({ ...projection, xDimension: e.target.value })}
              >
                {dimensionOptions.map((opt) => (
                  <option key={opt.key} value={opt.key}>{opt.label}</option>
                ))}
              </select>
            </label>
            <label className="ci-control-field">
              <span>Y-Axis Dimension</span>
              <select
                aria-label="Y-Axis Dimension"
                value={projection.yDimension}
                onChange={(e) => onChangeProjection({ ...projection, yDimension: e.target.value })}
              >
                {dimensionOptions.map((opt) => (
                  <option key={opt.key} value={opt.key}>{opt.label}</option>
                ))}
              </select>
            </label>
            <label className="ci-control-field">
              <span>Z-Axis Dimension</span>
              <select
                aria-label="Z-Axis Dimension"
                value={projection.zDimension}
                onChange={(e) => onChangeProjection({ ...projection, zDimension: e.target.value })}
              >
                {dimensionOptions.map((opt) => (
                  <option key={opt.key} value={opt.key}>{opt.label}</option>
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
            onChange={(e) => onChangeProjection({ ...projection, colorDimension: e.target.value })}
          >
            {dimensionOptions.map((opt) => (
              <option key={opt.key} value={opt.key}>{opt.label}</option>
            ))}
          </select>
        </label>

        <label className="ci-control-field">
          <span>Node Size Dimension</span>
          <select
            aria-label="Node Size Dimension"
            value={projection.sizeDimension}
            onChange={(e) => onChangeProjection({ ...projection, sizeDimension: e.target.value })}
          >
            {dimensionOptions.map((opt) => (
              <option key={opt.key} value={opt.key}>{opt.label}</option>
            ))}
          </select>
        </label>
      </div>

      <div className="ci-card-header">
        <div className="ci-meta-row" role="group" aria-label="Label display mode">
          <span className="ci-filter-label">Labels</span>
          {(
            [
              ["smart", "Smart labels"],
              ["all", "All labels"],
              ["focus", "Focus only"]
            ] as const
          ).map(([mode, text]) => (
            <button
              key={mode}
              type="button"
              className="ci-chip"
              data-selected={labelMode === mode}
              aria-pressed={labelMode === mode}
              onClick={() => onChangeLabelMode(mode)}
            >
              {text}
            </button>
          ))}
        </div>

        <div className="ci-meta-row" role="group" aria-label="Neighborhood focus depth">
          <span className="ci-filter-label">Focus</span>
          {(
            [
              [0, "All"],
              [1, "1-hop"],
              [2, "2-hop"]
            ] as const
          ).map(([depth, text]) => (
            <button
              key={depth}
              type="button"
              className="ci-chip"
              data-selected={neighborhoodDepth === depth}
              aria-pressed={neighborhoodDepth === depth}
              onClick={() => onChangeNeighborhoodDepth(depth)}
            >
              {text}
            </button>
          ))}
        </div>

        <div className="ci-meta-row" role="group" aria-label="3D camera controls">
          <button type="button" className="ci-chip" data-selected={showEdges} onClick={onToggleEdges}>
            {showEdges ? "Edges On" : "Edges Off"}
          </button>
          <button type="button" className="ci-chip" data-selected={autoOrbit} onClick={onToggleAutoOrbit}>
            {autoOrbit ? "Stop Orbit" : "Auto-Orbit"}
          </button>
          <button type="button" className="ci-chip" onClick={onResetCamera}>
            Reset Camera
          </button>
          <button type="button" className="ci-chip" aria-label="Zoom out" onClick={onZoomOut}>
            −
          </button>
          <button type="button" className="ci-chip" aria-label="Zoom in" onClick={onZoomIn}>
            +
          </button>
        </div>
      </div>
    </>
  );
}
