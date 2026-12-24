"use client";

import { useEffect, useMemo, useRef, useState, type PointerEvent, type WheelEvent } from "react";
import type {
  InspectorEdgeKind,
  InspectorGraphEdge,
  InspectorGraphNode,
  InspectorGraphSnapshot
} from "fluxiq/connections/inspector";
import {
  DEFAULT_CAMERA_3D,
  buildAvailableDimensions,
  buildItemHref,
  compute3DAxesCubeLayout,
  compute3DConstellationLayout,
  describeEdgeConnection,
  formatEvidenceGradeLabel,
  formatLayerLabel,
  formatNodeKindLabel,
  hitTestScene3D,
  projectScene3D,
  type Camera3DState,
  type HitTestResult3D,
  type InspectorSelection,
  type LabelDisplayMode,
  type NeighborhoodDepth,
  type NeighborhoodResult,
  type ProjectionConfig
} from "../model";
import { Graph3DControlsBar } from "./Graph3DControlsBar";
import { Graph3DLegend } from "./Graph3DLegend";
import { resolveCanvasThemePalette } from "./canvasPrimitives";
import { renderGraph3D } from "./renderGraph3D";

export type ModelGraph3DCanvasProps = {
  readonly snapshot: InspectorGraphSnapshot;
  readonly viewMode: "3d_web" | "3d_axes";
  readonly projection: ProjectionConfig;
  readonly selection: InspectorSelection;
  readonly labelMode: LabelDisplayMode;
  readonly neighborhoodDepth: NeighborhoodDepth;
  readonly neighborhood: NeighborhoodResult | null;
  readonly onChangeProjection: (next: ProjectionConfig) => void;
  readonly onChangeLabelMode: (mode: LabelDisplayMode) => void;
  readonly onChangeNeighborhoodDepth: (depth: NeighborhoodDepth) => void;
  readonly onSelectNode: (node: InspectorGraphNode) => void;
  readonly onSelectEdge: (edge: InspectorGraphEdge) => void;
  readonly onClearSelection: () => void;
  readonly onOpenNodePage?: (href: string) => void;
};

type DragSession = {
  readonly pointerId: number;
  readonly mode: "orbit" | "pan";
  readonly startX: number;
  readonly startY: number;
  readonly lastX: number;
  readonly lastY: number;
  readonly moved: boolean;
};

const DEFAULT_CANVAS_WIDTH = 920;
const DEFAULT_CANVAS_HEIGHT = 540;

function clampCamera(cam: Camera3DState): Camera3DState {
  const pitch = cam.pitch < -1.38 ? -1.38 : cam.pitch > 1.38 ? 1.38 : cam.pitch;
  const distance = cam.distance < 1.45 ? 1.45 : cam.distance > 7.5 ? 7.5 : cam.distance;
  return { ...cam, pitch, distance };
}

export function ModelGraph3DCanvas({
  snapshot,
  viewMode,
  projection,
  selection,
  labelMode,
  neighborhoodDepth,
  neighborhood,
  onChangeProjection,
  onChangeLabelMode,
  onChangeNeighborhoodDepth,
  onSelectNode,
  onSelectEdge,
  onClearSelection,
  onOpenNodePage
}: ModelGraph3DCanvasProps) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragRef = useRef<DragSession | null>(null);

  const [size, setSize] = useState({ width: DEFAULT_CANVAS_WIDTH, height: DEFAULT_CANVAS_HEIGHT });
  const [camera, setCamera] = useState<Camera3DState>(DEFAULT_CAMERA_3D);
  const [showEdges, setShowEdges] = useState(true);
  const [autoOrbit, setAutoOrbit] = useState(false);
  const [hoveredTarget, setHoveredTarget] = useState<HitTestResult3D>(null);
  const [isDragging, setIsDragging] = useState(false);

  const dimensionOptions = useMemo(
    () => buildAvailableDimensions(snapshot.dimensions),
    [snapshot.dimensions]
  );

  const scene = useMemo(
    () =>
      viewMode === "3d_axes"
        ? compute3DAxesCubeLayout(snapshot, projection)
        : compute3DConstellationLayout(snapshot, projection),
    [snapshot, viewMode, projection]
  );

  const projected = useMemo(
    () => projectScene3D(scene, camera, size.width, size.height),
    [scene, camera, size.width, size.height]
  );

  const activeEdgeKinds = useMemo<readonly InspectorEdgeKind[]>(() => {
    const kinds = new Set<InspectorEdgeKind>();
    for (const edge of snapshot.edges) kinds.add(edge.kind);
    return [...kinds].sort();
  }, [snapshot.edges]);

  useEffect(() => {
    const el = viewportRef.current;
    if (el === null || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect === undefined || rect.width < 100) return;
      setSize({
        width: Math.round(rect.width),
        height: Math.max(480, Math.round(rect.height))
      });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!autoOrbit) return;
    let frameId = 0;
    const tick = () => {
      setCamera((prev) => ({ ...prev, yaw: prev.yaw + 0.005 }));
      frameId = window.requestAnimationFrame(tick);
    };
    frameId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frameId);
  }, [autoOrbit]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) return;
    const ctx = canvas.getContext("2d");
    if (ctx === null) return;
    const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
    const pixelW = Math.round(size.width * dpr);
    const pixelH = Math.round(size.height * dpr);
    if (canvas.width !== pixelW || canvas.height !== pixelH) {
      canvas.width = pixelW;
      canvas.height = pixelH;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const palette = resolveCanvasThemePalette(canvas);
    renderGraph3D(ctx, projected, palette, {
      showEdges,
      labelMode,
      selection,
      hoveredTarget,
      neighborhood,
      isolateNeighborhood: neighborhoodDepth > 0 && neighborhood !== null
    });
  }, [projected, size, showEdges, labelMode, selection, hoveredTarget, neighborhood, neighborhoodDepth]);

  function getCanvasCoords(event: { clientX: number; clientY: number }): { x: number; y: number } {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (rect === undefined) return { x: 0, y: 0 };
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  function handlePointerDown(event: PointerEvent<HTMLCanvasElement>) {
    if (event.button !== 0 && event.button !== 2) return;
    const mode: "orbit" | "pan" = event.shiftKey || event.button === 2 ? "pan" : "orbit";
    setAutoOrbit(false);
    setIsDragging(true);
    dragRef.current = {
      pointerId: event.pointerId,
      mode,
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      lastY: event.clientY,
      moved: false
    };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }

  function handlePointerMove(event: PointerEvent<HTMLCanvasElement>) {
    const drag = dragRef.current;
    if (drag !== null && drag.pointerId === event.pointerId) {
      const dx = event.clientX - drag.lastX;
      const dy = event.clientY - drag.lastY;
      const totalDist = Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY);
      dragRef.current = {
        ...drag,
        lastX: event.clientX,
        lastY: event.clientY,
        moved: drag.moved || totalDist >= 5
      };
      if (drag.mode === "pan") {
        setCamera((prev) => ({ ...prev, panX: prev.panX + dx, panY: prev.panY + dy }));
      } else {
        setCamera((prev) =>
          clampCamera({ ...prev, yaw: prev.yaw + dx * 0.008, pitch: prev.pitch + dy * 0.008 })
        );
      }
      return;
    }

    const { x, y } = getCanvasCoords(event);
    setHoveredTarget(hitTestScene3D(projected, x, y, { includeEdges: showEdges }));
  }

  function handlePointerUp(event: PointerEvent<HTMLCanvasElement>) {
    const drag = dragRef.current;
    dragRef.current = null;
    setIsDragging(false);
    event.currentTarget.releasePointerCapture?.(event.pointerId);

    if (drag === null || drag.moved) return;
    const { x, y } = getCanvasCoords(event);
    const hit = hitTestScene3D(projected, x, y, { includeEdges: showEdges });
    if (hit === null) {
      onClearSelection();
    } else if (hit.kind === "node") {
      onSelectNode(hit.node.world.node);
    } else {
      onSelectEdge(hit.edge.world.edge);
    }
  }

  function handleDoubleClick(event: { clientX: number; clientY: number }) {
    const { x, y } = getCanvasCoords(event);
    const hit = hitTestScene3D(projected, x, y, { includeEdges: false });
    if (hit?.kind !== "node") return;
    const href = buildItemHref(hit.node.world.node.id);
    if (onOpenNodePage !== undefined) {
      onOpenNodePage(href);
    } else if (typeof window !== "undefined") {
      window.location.assign(href);
    }
  }

  function handleWheel(event: WheelEvent<HTMLCanvasElement>) {
    event.preventDefault();
    const factor = event.deltaY > 0 ? 1.09 : 0.92;
    setCamera((prev) => clampCamera({ ...prev, distance: prev.distance * factor }));
  }

  const hoveredEdgeInfo = useMemo(() => {
    if (hoveredTarget?.kind !== "edge") return null;
    return describeEdgeConnection(snapshot, hoveredTarget.edge.world.edge);
  }, [snapshot, hoveredTarget]);

  const cursorClass = isDragging
    ? "ci-canvas-3d ci-cursor-grabbing"
    : hoveredTarget !== null
      ? "ci-canvas-3d ci-cursor-pointer"
      : "ci-canvas-3d ci-cursor-grab";

  return (
    <section className="ci-canvas-shell" aria-label="Interactive 3D symbolic model graph">
      <Graph3DControlsBar
        viewMode={viewMode}
        projection={projection}
        dimensionOptions={dimensionOptions}
        labelMode={labelMode}
        neighborhoodDepth={neighborhoodDepth}
        showEdges={showEdges}
        autoOrbit={autoOrbit}
        onChangeProjection={onChangeProjection}
        onChangeLabelMode={onChangeLabelMode}
        onChangeNeighborhoodDepth={onChangeNeighborhoodDepth}
        onToggleEdges={() => setShowEdges((prev) => !prev)}
        onToggleAutoOrbit={() => setAutoOrbit((prev) => !prev)}
        onResetCamera={() => {
          setAutoOrbit(false);
          setCamera(DEFAULT_CAMERA_3D);
        }}
        onZoomOut={() =>
          setCamera((prev) => clampCamera({ ...prev, distance: prev.distance * 1.15 }))
        }
        onZoomIn={() =>
          setCamera((prev) => clampCamera({ ...prev, distance: prev.distance * 0.87 }))
        }
      />

      <div ref={viewportRef} className="ci-svg-viewport ci-canvas-viewport">
        {snapshot.nodes.length === 0 ? (
          <p className="ci-empty">No symbolic items match the active filters.</p>
        ) : (
          <canvas
            ref={canvasRef}
            className={cursorClass}
            width={size.width}
            height={size.height}
            role="img"
            aria-label={
              viewMode === "3d_axes"
                ? `3D dimension cube of ${scene.xLabel}, ${scene.yLabel}, and ${scene.zLabel}`
                : "3D layered constellation graph of symbolic knowledge"
            }
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerLeave={() => {
              if (!isDragging) setHoveredTarget(null);
            }}
            onDoubleClick={handleDoubleClick}
            onWheel={handleWheel}
            onContextMenu={(event) => event.preventDefault()}
          />
        )}

        <div className="ci-canvas-hud" aria-hidden="true">
          Drag: Orbit · Shift+Drag: Pan · Scroll: Zoom · Click: Discover · Double-click: Fact Page
        </div>

        {hoveredTarget?.kind === "node" ? (
          <div className="ci-tooltip" role="status">
            <div className="ci-tooltip-title">{hoveredTarget.node.world.node.label}</div>
            <div className="ci-tooltip-meta">
              {formatNodeKindLabel(hoveredTarget.node.world.node.kind)} ·{" "}
              {formatLayerLabel(hoveredTarget.node.world.node.layer)} ·{" "}
              {formatEvidenceGradeLabel(hoveredTarget.node.world.node.evidenceGrade)}
            </div>
            <div className="ci-tooltip-meta ci-mono">
              {viewMode === "3d_axes"
                ? `${projection.xDimension}=${hoveredTarget.node.world.xValueLabel} · ${projection.yDimension}=${hoveredTarget.node.world.yValueLabel} · ${projection.zDimension}=${hoveredTarget.node.world.zValueLabel} · `
                : `degree=${hoveredTarget.node.world.degree} · `}
              {projection.colorDimension}={hoveredTarget.node.world.colorValueLabel} ·{" "}
              {projection.sizeDimension}={hoveredTarget.node.world.sizeValueLabel}
            </div>
          </div>
        ) : hoveredEdgeInfo !== null ? (
          <div className="ci-tooltip" role="status">
            <div className="ci-tooltip-title">{hoveredEdgeInfo.relationLabel}</div>
            <div className="ci-tooltip-meta">{hoveredEdgeInfo.plainEnglish}</div>
            <div className="ci-tooltip-meta">Click edge to inspect connection</div>
          </div>
        ) : null}
      </div>

      <Graph3DLegend colorLegend={scene.colorLegend} activeEdgeKinds={activeEdgeKinds} />
    </section>
  );
}
