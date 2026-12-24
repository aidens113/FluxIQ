import {
  formatCompactNodeLabel,
  formatEdgeKindLabel,
  type HitTestResult3D,
  type InspectorSelection,
  type LabelDisplayMode,
  type NeighborhoodResult,
  type ProjectedEdge3D,
  type ProjectedNode3D,
  type ProjectedScene3D
} from "../model";
import {
  boxesOverlap,
  drawArrowHead,
  drawPillText,
  resolveColorToken,
  traceNodeShape,
  type CanvasThemePalette,
  type LabelBox
} from "./canvasPrimitives";

export type RenderGraph3DOptions = {
  readonly showEdges: boolean;
  readonly labelMode: LabelDisplayMode;
  readonly selection: InspectorSelection;
  readonly hoveredTarget: HitTestResult3D;
  readonly neighborhood: NeighborhoodResult | null;
  readonly isolateNeighborhood: boolean;
};

function drawLayerPlanes(
  ctx: CanvasRenderingContext2D,
  scene: ProjectedScene3D,
  palette: CanvasThemePalette
): void {
  for (const item of scene.layerPlanes) {
    if (item.screenCorners.some((pt) => !pt.visible)) continue;
    const planeColor = resolveColorToken(item.plane.colorToken, palette);
    ctx.save();
    ctx.beginPath();
    item.screenCorners.forEach((pt, idx) => {
      if (idx === 0) ctx.moveTo(pt.x, pt.y);
      else ctx.lineTo(pt.x, pt.y);
    });
    ctx.closePath();
    ctx.globalAlpha = 0.045;
    ctx.fillStyle = planeColor;
    ctx.fill();
    ctx.globalAlpha = 0.24;
    ctx.strokeStyle = planeColor;
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.stroke();
    ctx.setLineDash([]);

    if (item.labelPoint.visible) {
      ctx.globalAlpha = 0.65;
      ctx.font = `600 10.5px ${palette.fontMono}`;
      ctx.fillStyle = planeColor;
      ctx.fillText(item.plane.label, item.labelPoint.x, item.labelPoint.y);
    }
    ctx.restore();
  }
}

function drawCubeWireframe(
  ctx: CanvasRenderingContext2D,
  scene: ProjectedScene3D,
  palette: CanvasThemePalette
): void {
  for (const item of scene.cubeEdges) {
    if (!item.from.visible || !item.to.visible) continue;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(item.from.x, item.from.y);
    ctx.lineTo(item.to.x, item.to.y);
    if (item.segment.primaryAxis !== undefined) {
      ctx.strokeStyle =
        item.segment.primaryAxis === "x"
          ? palette.accent
          : item.segment.primaryAxis === "y"
            ? palette.success
            : palette.warning;
      ctx.lineWidth = 1.8;
      ctx.globalAlpha = 0.85;
    } else {
      ctx.strokeStyle = palette.edge;
      ctx.lineWidth = 1;
      ctx.globalAlpha = 0.35;
      ctx.setLineDash([3, 4]);
    }
    ctx.stroke();
    ctx.restore();
  }

  for (const item of scene.cubeLabels) {
    if (!item.point.visible) continue;
    ctx.save();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    if (item.label.kind === "title") {
      ctx.font = `600 11px ${palette.fontSans}`;
      ctx.fillStyle =
        item.label.axis === "x"
          ? palette.accent
          : item.label.axis === "y"
            ? palette.success
            : palette.warning;
      ctx.globalAlpha = 0.95;
    } else {
      ctx.font = `500 9.5px ${palette.fontMono}`;
      ctx.fillStyle = palette.textDim;
      ctx.globalAlpha = 0.8;
    }
    ctx.fillText(item.label.text, item.point.x, item.point.y);
    ctx.restore();
  }
}

/**
 * Renders the full perspective-projected 3D symbolic graph onto an HTML5 Canvas 2D context.
 */
export function renderGraph3D(
  ctx: CanvasRenderingContext2D,
  scene: ProjectedScene3D,
  palette: CanvasThemePalette,
  options: RenderGraph3DOptions
): void {
  ctx.clearRect(0, 0, scene.width, scene.height);
  ctx.fillStyle = palette.canvas;
  ctx.fillRect(0, 0, scene.width, scene.height);

  if (scene.mode === "3d_web") {
    drawLayerPlanes(ctx, scene, palette);
  } else {
    drawCubeWireframe(ctx, scene, palette);
  }

  const selectedNodeId = options.selection?.kind === "node" ? options.selection.nodeId : null;
  const selectedEdgeId = options.selection?.kind === "edge" ? options.selection.edgeId : null;
  const hoveredNodeId =
    options.hoveredTarget?.kind === "node" ? options.hoveredTarget.node.world.node.id : null;
  const hoveredEdgeId =
    options.hoveredTarget?.kind === "edge" ? options.hoveredTarget.edge.world.edge.id : null;
  const neighborhood = options.isolateNeighborhood ? options.neighborhood : null;

  let selectedEdgeEndpoints: ReadonlySet<string> | null = null;
  if (selectedEdgeId !== null) {
    const match = scene.edges.find((e) => e.world.edge.id === selectedEdgeId);
    if (match !== undefined) {
      selectedEdgeEndpoints = new Set([match.world.sourceId, match.world.targetId]);
    }
  }

  if (options.showEdges) {
    let highlightedEdge: ProjectedEdge3D | null = null;
    for (const edge of scene.edges) {
      if (!edge.visible) continue;
      const edgeId = edge.world.edge.id;
      if (edgeId === selectedEdgeId || edgeId === hoveredEdgeId) {
        highlightedEdge = edge;
        continue;
      }
      const inNeighborhood = neighborhood === null || neighborhood.edgeIds.has(edgeId);
      const touchesFocus =
        selectedNodeId !== null &&
        (edge.world.sourceId === selectedNodeId || edge.world.targetId === selectedNodeId);
      const color = resolveColorToken(edge.world.colorToken, palette);

      ctx.save();
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = touchesFocus ? 1.7 : 1.05;
      ctx.globalAlpha = !inNeighborhood
        ? 0.08
        : touchesFocus
          ? Math.min(0.92, edge.depthOpacity + 0.15)
          : edge.depthOpacity * 0.45;
      ctx.beginPath();
      ctx.moveTo(edge.x1, edge.y1);
      ctx.lineTo(edge.x2, edge.y2);
      ctx.stroke();
      if (inNeighborhood) drawArrowHead(ctx, edge, touchesFocus ? 7.5 : 5.5);
      ctx.restore();
    }

    if (highlightedEdge !== null) {
      const color = resolveColorToken(highlightedEdge.world.colorToken, palette);
      ctx.save();
      ctx.strokeStyle = color;
      ctx.globalAlpha = 0.28;
      ctx.lineWidth = 8;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(highlightedEdge.x1, highlightedEdge.y1);
      ctx.lineTo(highlightedEdge.x2, highlightedEdge.y2);
      ctx.stroke();

      ctx.globalAlpha = 0.98;
      ctx.lineWidth = 2.6;
      ctx.fillStyle = color;
      ctx.stroke();
      drawArrowHead(ctx, highlightedEdge, 9.5);
      drawPillText(
        ctx,
        `${formatEdgeKindLabel(highlightedEdge.world.edge.kind)} · ${highlightedEdge.world.edge.confidence === undefined ? "unscored" : `${(highlightedEdge.world.edge.confidence * 100).toFixed(0)}%`}`,
        (highlightedEdge.x1 + highlightedEdge.x2) / 2 + 6,
        (highlightedEdge.y1 + highlightedEdge.y2) / 2 - 8,
        palette,
        color,
        true
      );
      ctx.restore();
    }
  }

  for (const pt of scene.nodes) {
    if (!pt.visible) continue;
    const nodeId = pt.world.node.id;
    const isSelected = nodeId === selectedNodeId;
    const isHovered = nodeId === hoveredNodeId;
    const isEdgeEndpoint = selectedEdgeEndpoints?.has(nodeId) ?? false;
    const inNeighborhood = neighborhood === null || neighborhood.nodeIds.has(nodeId);
    const fill = resolveColorToken(pt.world.colorToken, palette);
    const radius = isSelected || isHovered ? pt.screenRadius * 1.18 : pt.screenRadius;

    ctx.save();
    ctx.globalAlpha =
      isSelected || isHovered || isEdgeEndpoint ? 1 : !inNeighborhood ? 0.15 : pt.depthOpacity;

    if (isSelected || isHovered || isEdgeEndpoint) {
      ctx.save();
      ctx.globalAlpha = isSelected ? 0.34 : 0.25;
      ctx.fillStyle = fill;
      traceNodeShape(ctx, pt.world.shape, pt.screenX, pt.screenY, radius + 5.5);
      ctx.fill();
      ctx.restore();
    }

    ctx.fillStyle = fill;
    ctx.strokeStyle = isSelected || isHovered || isEdgeEndpoint ? palette.text : palette.canvas;
    ctx.lineWidth = isSelected || isHovered ? 2.2 : 1.3;
    traceNodeShape(ctx, pt.world.shape, pt.screenX, pt.screenY, radius);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  const placedBoxes: LabelBox[] = [];
  const labelCandidates: readonly ProjectedNode3D[] = [...scene.nodes].reverse();

  for (const pt of labelCandidates) {
    if (!pt.visible) continue;
    const nodeId = pt.world.node.id;
    const isPriority =
      nodeId === selectedNodeId ||
      nodeId === hoveredNodeId ||
      (selectedEdgeEndpoints?.has(nodeId) ?? false);
    const isNeighbor = options.neighborhood !== null && options.neighborhood.nodeIds.has(nodeId);
    const isLandmark = scene.landmarkNodeIds.has(nodeId);

    const shouldConsider =
      isPriority ||
      (options.labelMode === "all" && (neighborhood === null || neighborhood.nodeIds.has(nodeId))) ||
      (options.labelMode === "smart" && (isNeighbor || (neighborhood === null && isLandmark)));

    if (!shouldConsider) continue;

    const text = formatCompactNodeLabel(pt.world.node.label);
    const labelX = pt.screenX + pt.screenRadius + 6;
    const labelY = pt.screenY;
    ctx.font = `${isPriority ? "600" : "500"} ${isPriority ? 11.5 : 10.5}px ${palette.fontSans}`;
    const estimatedWidth = Math.ceil(ctx.measureText(text).width) + 12;
    const box: LabelBox = { x: labelX, y: labelY - 10, w: estimatedWidth, h: 20 };

    if (!isPriority && placedBoxes.some((existing) => boxesOverlap(existing, box))) {
      continue;
    }

    const border = isPriority ? resolveColorToken(pt.world.colorToken, palette) : palette.edge;
    placedBoxes.push(drawPillText(ctx, text, labelX, labelY, palette, border, isPriority));
  }
}
