import type { NodeShapeKind } from "../model";

export type ShapeLegendGlyphProps = {
  readonly shape: NodeShapeKind;
  readonly color?: string;
  readonly size?: number;
};

/**
 * Renders a crisp inline SVG glyph matching the 3D canvas node shape
 * for legends and Discovery Drawer badges.
 */
export function ShapeLegendGlyph({
  shape,
  color = "currentColor",
  size = 13
}: ShapeLegendGlyphProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      aria-hidden="true"
      className="ci-shape-glyph"
    >
      {shape === "circle" ? (
        <circle cx="8" cy="8" r="5.5" fill={color} />
      ) : shape === "hexagon" ? (
        <polygon points="8,1.8 13.4,4.9 13.4,11.1 8,14.2 2.6,11.1 2.6,4.9" fill={color} />
      ) : shape === "diamond" ? (
        <polygon points="8,1.6 14.4,8 8,14.4 1.6,8" fill={color} />
      ) : shape === "rounded_square" ? (
        <rect x="2.6" y="2.6" width="10.8" height="10.8" rx="2.8" fill={color} />
      ) : shape === "triangle" ? (
        <polygon points="8,2 14.2,13.2 1.8,13.2" fill={color} />
      ) : (
        <polygon
          points="5.5,1.8 10.5,1.8 14.2,5.5 14.2,10.5 10.5,14.2 5.5,14.2 1.8,10.5 1.8,5.5"
          fill={color}
        />
      )}
    </svg>
  );
}
