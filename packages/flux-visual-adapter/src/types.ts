import type {
  DepthBucket,
  FactAtom,
  ReferenceFrameKind
} from "@fluxiq/contracts/connections";

/** Raw client-side RGBA pixel buffer (`data.length === width * height * 4`). Never stored in `.fxkm`. */
export type RgbaFrame = {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
  readonly timestampMs: number;
  readonly frameIndex: number;
};

/** Axis-aligned pixel bounding box inside a frame. Kept client-side in `ref` maps. */
export type BoundingBox = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

/** Tier 1 qualitative structural shape class for a visual region. */
export type VisualShapeClass =
  | "pill"
  | "rect_button"
  | "card"
  | "input_box"
  | "bar"
  | "badge"
  | "modal_overlay"
  | "icon_tile"
  | "panel";

/** Tier 1 coarse aspect ratio category. */
export type AspectBucket = "tall" | "square" | "wide" | "banner";

/** Tier 1 coarse area category relative to frame area. */
export type SizeBucket = "tiny" | "small" | "medium" | "large" | "huge";

/** Tier 1 photometric contrast and semantic cue polarity. */
export type ContrastPolarity =
  | "high_contrast_cta"
  | "muted_inactive"
  | "dark_on_light"
  | "light_on_dark"
  | "accent_highlight";

/** Tier 1 border and elevation cue. */
export type BorderStyle =
  | "solid_border"
  | "rounded_box"
  | "shadowed_elevated"
  | "borderless";

/** Tier 1 coarse foreground/midground/background depth stratum. */
export type DepthLayer = "foreground" | "midground" | "background";

/** Persistent client-side entity lifecycle status. */
export type VisualEntityLifecycle = "candidate" | "tracked" | "established" | "archived";

/** Exact symbolic topological relation between two visual entities. */
export type TopologyRelationKind =
  | "contains"
  | "inside"
  | "adjacent_to"
  | "aligned_with"
  | "occludes";

/** Directed symbolic topological relation emitted from client tracking. */
export type TopologyRelation = {
  readonly kind: TopologyRelationKind;
  readonly fromEntityId: string;
  readonly toEntityId: string;
};

/** Client-only RGB summary used strictly inside pixel extraction and tracking. */
export type ClientRgbColor = {
  readonly r: number;
  readonly g: number;
  readonly b: number;
};

/** Client-only compact signature supporting fast IoU+prototype matching. Never exported to `.fxkm`. */
export type ClientVisualSignature = {
  readonly dHashHi: number;
  readonly dHashLo: number;
  readonly edgeBins: readonly number[];
  readonly meanColor: ClientRgbColor;
  readonly lumaBucket: number;
  readonly chromaBucket: number;
};

/** Tier 1 qualitative structural attributes + Tier 2 compact prototype ID (`vproto:<12hex>`). */
export type VisualSymbolicAttributes = {
  readonly shapeClass: VisualShapeClass;
  readonly aspectBucket: AspectBucket;
  readonly sizeBucket: SizeBucket;
  readonly contrastPolarity: ContrastPolarity;
  readonly borderStyle: BorderStyle;
  readonly textBearing: boolean;
  readonly hasIconCue: boolean;
  readonly depthLayer: DepthLayer;
  readonly depthBucket: DepthBucket;
  readonly referenceFrame: ReferenceFrameKind;
  readonly vprotoId: string;
  readonly alignedGridGroup?: string;
};

/** Raw extracted region returned from dirty-rect region proposal (client-side only). */
export type ExtractedVisualRegion = {
  readonly tempId: string;
  readonly bounds: BoundingBox;
  readonly parentTempId?: string;
  readonly attributes: VisualSymbolicAttributes;
  readonly signature: ClientVisualSignature;
  readonly elevationScore: number;
  readonly localBackground: ClientRgbColor;
  readonly edgeDensity: number;
  readonly textStripeDensity: number;
  readonly isFilledInterior: boolean;
};

/** Persistent client-tracked visual entity linking client geometry to symbolic attributes. */
export type VisualEntity = {
  readonly entityId: string;
  readonly lifecycle: VisualEntityLifecycle;
  readonly bounds: BoundingBox;
  readonly velocityPx: { readonly dx: number; readonly dy: number };
  readonly parentEntityId?: string;
  readonly childEntityIds: readonly string[];
  readonly attributes: VisualSymbolicAttributes;
  readonly signature: ClientVisualSignature;
  readonly elevationScore: number;
  readonly occludedByEntityId?: string;
  readonly isOccluded: boolean;
  readonly firstSeenFrame: number;
  readonly lastSeenFrame: number;
  readonly seenCount: number;
  readonly missedFrames: number;
  readonly observedMotionFrames: number;
  readonly lastActionLabel?: string;
};

/** Dirty tile coordinate emitted by `TileDiffEngine`. */
export type DirtyTile = {
  readonly tx: number;
  readonly ty: number;
  readonly rect: BoundingBox;
};

/** Global camera/pan shift estimate in tile and pixel units. */
export type GlobalShiftVector = {
  readonly dxTiles: number;
  readonly dyTiles: number;
  readonly dxPx: number;
  readonly dyPx: number;
  readonly confidence: number;
};

/** Output of one change-driven tile-diff frame update. */
export type TileDiffResult = {
  readonly isColdFrame: boolean;
  readonly tileSize: number;
  readonly tilesX: number;
  readonly tilesY: number;
  readonly totalTiles: number;
  readonly dirtyTileCount: number;
  readonly dirtyRects: readonly BoundingBox[];
  readonly globalShift: GlobalShiftVector;
  readonly changedRatio: number;
  readonly diffMs: number;
};

/** Configuration for `TileDiffEngine`. */
export type TileDiffOptions = {
  /** Tile side length in pixels (`16` or `32`). Default `32`. */
  readonly tileSize?: 16 | 32;
  /** Pixel sampling stride inside each tile (`4` for <1ms 1080p, `2` for fine, `1` for exact). Default `4`. */
  readonly sampleStride?: 1 | 2 | 4;
  /** Per-tile mean luma/chroma delta threshold marking a tile dirty. Default `3`. */
  readonly tileDeltaThreshold?: number;
  /** Hash-sample fraction threshold marking a tile dirty on fine structure change. Default `0.02`. */
  readonly sampleDiffThreshold?: number;
  /** Pixel channel delta threshold for a single sample mismatch. Default `12`. */
  readonly pixelDiffThreshold?: number;
  /** Maximum tile shift radius probed when estimating camera pan/scroll. Default `4`. */
  readonly maxShiftTiles?: number;
};

/** Configuration for `VisualEntityTracker`. */
export type EntityTrackerOptions = {
  /** Hard working-memory capacity for live+archived entities (client-side memory control). Default `256`. */
  readonly entityCapacity?: number;
  /** Number of observed frames before `candidate` -> `tracked`. Default `1`. */
  readonly trackAfterFrames?: number;
  /** Number of observed frames before `tracked` -> `established`. Default `2`. */
  readonly establishAfterFrames?: number;
  /** Consecutive missing frames before non-occluded entity transitions to `archived`. Default `3`. */
  readonly archiveAfterMissedFrames?: number;
  /** Minimum spatial IoU to associate detections across frames. Default `0.25`. */
  readonly iouThreshold?: number;
  /** Minimum prototype similarity [0..1] when spatial IoU is low/zero (e.g., fast-moving target). Default `0.78`. */
  readonly protoSimilarityThreshold?: number;
  /** Pixel residual motion threshold separating `independently_moving` from `world_stationary`. Default `6`. */
  readonly independentMotionPx?: number;
};

/** Result of one client-side visual tracker update. */
export type TrackerUpdateResult = {
  readonly entities: readonly VisualEntity[];
  readonly activeEntities: readonly VisualEntity[];
  readonly relations: readonly TopologyRelation[];
  readonly topologyFacts: readonly FactAtom[];
  readonly evictedEntityIds: readonly string[];
};

/** Privileged offline ground-truth box paired with a training frame (never exposed at runtime!). */
export type PrivilegedGroundTruthLabel = {
  readonly labelId: string;
  readonly bounds: BoundingBox;
  readonly visualRole: string;
  readonly affordance?: string;
  readonly isTarget?: boolean;
  readonly privilegedAttributes?: Readonly<Record<string, string | number | boolean>>;
};

/** Offline paired episode for Tier 3 privileged-data symbolic rule training. */
export type VisualTrainingEpisode = {
  readonly episodeId: string;
  readonly contextKey: string;
  readonly beforeFrame: RgbaFrame;
  readonly afterFrame?: RgbaFrame;
  readonly privilegedLabels: readonly PrivilegedGroundTruthLabel[];
  readonly action: string;
  readonly targetLabelId: string;
  readonly outcome: "matched" | "unexpected" | "transport_error";
  /** Optional explicit expected post-action symbolic facts (defaults to `workflow_status("completed")`). */
  readonly expectedAfterFacts?: readonly FactAtom[];
  readonly errorKind?: string;
  readonly observedAtMs?: number;
};

/** Client-private geometry resolved from an opaque `EnvironmentNode.ref`. */
export type ClientEntityGeometry = {
  readonly ref: string;
  readonly entityId: string;
  readonly bounds: BoundingBox;
  readonly centerX: number;
  readonly centerY: number;
  readonly vprotoId: string;
  readonly referenceFrame: ReferenceFrameKind;
};
