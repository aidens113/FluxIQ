import type {
  EvidenceGrade,
  InspectorEdgeKind,
  InspectorGraphEdge,
  InspectorGraphNode,
  InspectorNodeKind,
  KnowledgeLayer
} from "fluxiq/connections/inspector";

export type GraphViewMode = "web" | "projection";

export type DimensionOption = {
  readonly key: string;
  readonly label: string;
  readonly valueType: "categorical" | "numeric";
  readonly categories?: readonly string[];
};

export type ProjectionConfig = {
  readonly xDimension: string;
  readonly yDimension: string;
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
