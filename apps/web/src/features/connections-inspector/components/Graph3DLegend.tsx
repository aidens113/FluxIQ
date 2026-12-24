import type { InspectorEdgeKind } from "fluxiq/connections/inspector";
import {
  NODE_KIND_ORDER,
  NODE_SHAPE_BY_KIND,
  buildEdgeLegend,
  formatNodeKindLabel,
  type LegendSwatch
} from "../model";
import { ShapeLegendGlyph } from "./ShapeLegendGlyph";

export type Graph3DLegendProps = {
  readonly colorLegend: readonly LegendSwatch[];
  readonly activeEdgeKinds: readonly InspectorEdgeKind[];
};

export function Graph3DLegend({ colorLegend, activeEdgeKinds }: Graph3DLegendProps) {
  const edgeLegend = buildEdgeLegend(activeEdgeKinds);

  return (
    <div className="ci-legend-stack">
      <div className="ci-legend-row" aria-label="Node shape legend">
        <span className="ci-filter-label">Shapes</span>
        {NODE_KIND_ORDER.map((kind) => (
          <span key={kind} className="ci-legend-item">
            <ShapeLegendGlyph shape={NODE_SHAPE_BY_KIND[kind]} />
            <span>{formatNodeKindLabel(kind)}</span>
          </span>
        ))}
      </div>

      <div className="ci-legend-row" aria-label="Color legend">
        <span className="ci-filter-label">Color</span>
        {colorLegend.map((swatch) => (
          <span key={swatch.label} className="ci-legend-item">
            <span className="ci-legend-dot" style={{ backgroundColor: swatch.color }} />
            <span>{swatch.label}</span>
          </span>
        ))}
      </div>

      {edgeLegend.length > 0 ? (
        <div className="ci-legend-row" aria-label="Edge color legend">
          <span className="ci-filter-label">Edges</span>
          {edgeLegend.map((swatch) => (
            <span key={swatch.label} className="ci-legend-item">
              <span className="ci-legend-line" style={{ backgroundColor: swatch.color }} />
              <span>{swatch.label}</span>
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}
