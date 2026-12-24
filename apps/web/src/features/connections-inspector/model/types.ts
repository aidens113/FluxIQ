import type {
  EvidenceGrade,
  InspectorEdgeKind,
  InspectorGraphEdge,
  InspectorGraphNode,
  InspectorNodeKind,
  KnowledgeLayer
} from "fluxiq/connections/inspector";

export type GraphViewMode = "3d_web" | "3d_axes" | "projection";

export type LabelDisplayMode = "smart" | "all" | "focus";

export type NeighborhoodDepth = 0 | 1 | 2;

export type NodeShapeKind =
  | "hexagon"
  | "circle"
  | "diamond"
  | "rounded_square"
  | "triangle"
  | "octagon";

export type DimensionOption = {
  readonly key: string;
  readonly label: string;
  readonly valueType: "categorical" | "numeric";
  readonly categories?: readonly string[];
};

export type ProjectionConfig = {
  readonly xDimension: string;
  readonly yDimension: string;
  readonly zDimension: string;
  readonly colorDimension: string;
  readonly sizeDimension: string;
};

export type GraphFilterState = {
  readonly search: string;
  readonly layers: readonly KnowledgeLayer[];
  readonly kinds: readonly InspectorNodeKind[];
  readonly grades: readonly EvidenceGrade[];
  readonly edgeKinds: readonly InspectorEdgeKind[];
  readonly minSupportCount: string;
  readonly maxCounterexamples: string;
};

export type AxisTick = {
  readonly position: number;
  readonly label: string;
};

export type LegendSwatch = {
  readonly label: string;
  readonly color: string;
};

export type ProjectedNodePoint = {
  readonly node: InspectorGraphNode;
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly color: string;
  readonly xValueLabel: string;
  readonly yValueLabel: string;
  readonly colorValueLabel: string;
  readonly sizeValueLabel: string;
};

export type ProjectedEdgeSegment = {
  readonly edge: InspectorGraphEdge;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
};

export type CanvasLayoutResult = {
  readonly width: number;
  readonly height: number;
  readonly nodes: readonly ProjectedNodePoint[];
  readonly edges: readonly ProjectedEdgeSegment[];
  readonly xTicks: readonly AxisTick[];
  readonly yTicks: readonly AxisTick[];
  readonly xLabel: string;
  readonly yLabel: string;
  readonly colorLegend: readonly LegendSwatch[];
};

export type Vec3 = {
  readonly x: number;
  readonly y: number;
  readonly z: number;
};

export type Camera3DState = {
  readonly yaw: number;
  readonly pitch: number;
  readonly distance: number;
  readonly panX: number;
  readonly panY: number;
  readonly fov: number;
};

export type WorldNode3D = {
  readonly node: InspectorGraphNode;
  readonly position: Vec3;
  readonly baseRadius: number;
  readonly shape: NodeShapeKind;
  readonly colorToken: string;
  readonly degree: number;
  readonly xValueLabel: string;
  readonly yValueLabel: string;
  readonly zValueLabel: string;
  readonly colorValueLabel: string;
  readonly sizeValueLabel: string;
};

export type WorldEdge3D = {
  readonly edge: InspectorGraphEdge;
  readonly sourceId: string;
  readonly targetId: string;
  readonly colorToken: string;
};

export type LayerPlane3D = {
  readonly layer: KnowledgeLayer;
  readonly label: string;
  readonly z: number;
  readonly corners: readonly [Vec3, Vec3, Vec3, Vec3];
  readonly labelAnchor: Vec3;
  readonly colorToken: string;
};

export type CubeAxisSegment3D = {
  readonly id: string;
  readonly from: Vec3;
  readonly to: Vec3;
  readonly primaryAxis?: "x" | "y" | "z";
};

export type CubeAxisLabel3D = {
  readonly id: string;
  readonly text: string;
  readonly position: Vec3;
  readonly kind: "title" | "tick";
  readonly axis: "x" | "y" | "z";
};

export type Scene3DLayout = {
  readonly mode: "3d_web" | "3d_axes";
  readonly nodes: readonly WorldNode3D[];
  readonly edges: readonly WorldEdge3D[];
  readonly layerPlanes: readonly LayerPlane3D[];
  readonly cubeEdges: readonly CubeAxisSegment3D[];
  readonly cubeLabels: readonly CubeAxisLabel3D[];
  readonly landmarkNodeIds: ReadonlySet<string>;
  readonly xLabel: string;
  readonly yLabel: string;
  readonly zLabel: string;
  readonly colorLegend: readonly LegendSwatch[];
};

export type ProjectedPoint2D = {
  readonly x: number;
  readonly y: number;
  readonly depth: number;
  readonly scale: number;
  readonly visible: boolean;
};

export type ProjectedNode3D = {
  readonly world: WorldNode3D;
  readonly screenX: number;
  readonly screenY: number;
  readonly depth: number;
  readonly scale: number;
  readonly screenRadius: number;
  readonly depthOpacity: number;
  readonly visible: boolean;
};

export type ProjectedEdge3D = {
  readonly world: WorldEdge3D;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly averageDepth: number;
  readonly depthOpacity: number;
  readonly targetScreenRadius: number;
  readonly visible: boolean;
};

export type ProjectedLayerPlane3D = {
  readonly plane: LayerPlane3D;
  readonly screenCorners: readonly ProjectedPoint2D[];
  readonly labelPoint: ProjectedPoint2D;
  readonly averageDepth: number;
};

export type ProjectedCubeSegment3D = {
  readonly segment: CubeAxisSegment3D;
  readonly from: ProjectedPoint2D;
  readonly to: ProjectedPoint2D;
};

export type ProjectedCubeLabel3D = {
  readonly label: CubeAxisLabel3D;
  readonly point: ProjectedPoint2D;
};

export type ProjectedScene3D = {
  readonly width: number;
  readonly height: number;
  readonly mode: "3d_web" | "3d_axes";
  readonly nodes: readonly ProjectedNode3D[];
  readonly edges: readonly ProjectedEdge3D[];
  readonly layerPlanes: readonly ProjectedLayerPlane3D[];
  readonly cubeEdges: readonly ProjectedCubeSegment3D[];
  readonly cubeLabels: readonly ProjectedCubeLabel3D[];
  readonly landmarkNodeIds: ReadonlySet<string>;
};

export type NeighborhoodResult = {
  readonly focusNodeId: string;
  readonly depth: 1 | 2;
  readonly nodeIds: ReadonlySet<string>;
  readonly edgeIds: ReadonlySet<string>;
  readonly incomingEdges: readonly InspectorGraphEdge[];
  readonly outgoingEdges: readonly InspectorGraphEdge[];
  readonly neighborNodesById: ReadonlyMap<string, InspectorGraphNode>;
};

export type EdgeConnectionDescription = {
  readonly edge: InspectorGraphEdge;
  readonly sourceNode: InspectorGraphNode | undefined;
  readonly targetNode: InspectorGraphNode | undefined;
  readonly relationLabel: string;
  readonly plainEnglish: string;
};

export type HitTestResult3D =
  | { readonly kind: "node"; readonly node: ProjectedNode3D }
  | { readonly kind: "edge"; readonly edge: ProjectedEdge3D }
  | null;

export type InspectorSelection =
  | { readonly kind: "node"; readonly nodeId: string }
  | { readonly kind: "edge"; readonly edgeId: string }
  | null;
