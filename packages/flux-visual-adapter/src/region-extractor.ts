import { computeVisualPrototype } from "./prototype-hash.ts";
import {
  classifyAspect,
  classifyContrastPolarity,
  classifyShapeClass,
  classifySize,
  colorDistAt,
  depthLayerAndBucket,
  estimateDominantColor,
  lumaOf,
  measureRegionMetrics,
  readRgb
} from "./region-classifier.ts";
import type {
  BorderStyle,
  BoundingBox,
  ClientRgbColor,
  ExtractedVisualRegion,
  RgbaFrame
} from "./types.ts";

/** Options controlling dirty-rect hierarchical visual region extraction. */
export type RegionExtractorOptions = {
  /** Manhattan RGB delta threshold separating foreground surfaces from local background. Default `20`. */
  readonly colorThreshold?: number;
  /** Minimum pixel width/height for an extracted region. Default `8`. */
  readonly minRegionSide?: number;
  /** Minimum region area in square pixels. Default `80`. */
  readonly minRegionArea?: number;
  /** Downsample scale factor for connected-component labeling inside large rects. Default `2`. */
  readonly maskScale?: 1 | 2;
  /** Maximum container nesting depth for recursive child discovery. Default `4`. */
  readonly maxNestDepth?: number;
};

const DEFAULT_COLOR_THRESHOLD = 20;
const DEFAULT_MIN_REGION_SIDE = 8;
const DEFAULT_MIN_REGION_AREA = 80;
const DEFAULT_MASK_SCALE = 2;
const DEFAULT_MAX_NEST_DEPTH = 4;

type RawBox = {
  readonly bounds: BoundingBox;
  readonly parentTempId?: string;
  readonly localBg: ClientRgbColor;
  readonly tempId: string;
  readonly children: RawBox[];
};

function refineComponentBounds(
  data: Uint8Array,
  frameW: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  rawLeft: number,
  rawTop: number,
  rawRight: number,
  rawBottom: number,
  bgColor: ClientRgbColor,
  colorThreshold: number,
  scale: 1 | 2
): BoundingBox {
  if (scale <= 1) {
    return { x: rawLeft, y: rawTop, width: rawRight - rawLeft, height: rawBottom - rawTop };
  }
  const expand = scale;
  let left = Math.max(x0, rawLeft - expand);
  let right = Math.min(x1, rawRight + expand);
  let top = Math.max(y0, rawTop - expand);
  let bottom = Math.min(y1, rawBottom + expand);

  const colHasFg = (cx: number): boolean => {
    for (let cy = top; cy < bottom; cy += 1) {
      if (colorDistAt(data, frameW, cx, cy, bgColor) >= colorThreshold) return true;
    }
    return false;
  };
  const rowHasFg = (cy: number): boolean => {
    for (let cx = left; cx < right; cx += 1) {
      if (colorDistAt(data, frameW, cx, cy, bgColor) >= colorThreshold) return true;
    }
    return false;
  };

  while (left < rawLeft + scale && left + 1 < right && !colHasFg(left)) left += 1;
  while (right > rawRight - scale && right - 1 > left && !colHasFg(right - 1)) right -= 1;
  while (top < rawTop + scale && top + 1 < bottom && !rowHasFg(top)) top += 1;
  while (bottom > rawBottom - scale && bottom - 1 > top && !rowHasFg(bottom - 1)) bottom -= 1;
  return { x: left, y: top, width: right - left, height: bottom - top };
}

function detectAndTrimShadow(
  frame: RgbaFrame,
  box: BoundingBox,
  parentBg: ClientRgbColor
): { readonly bounds: BoundingBox; readonly trimmedElevation: number } {
  if (box.width < 60 || box.height < 40) return { bounds: box, trimmedElevation: 0 };
  const data = frame.data;
  const fw = frame.width;
  const parentLuma = lumaOf(parentBg);
  const fill = estimateDominantColor(frame, box, false);
  const fillLuma = lumaOf(fill);
  if (fillLuma <= parentLuma) return { bounds: box, trimmedElevation: 0 };

  // Find tight core matching the dominant bright surface (separates elevated dialogs from darker
  // occluded shapes touching their edges behind a scrim!).
  let coreLeft = box.x + box.width;
  let coreRight = box.x;
  let coreTop = box.y + box.height;
  let coreBottom = box.y;
  const yEnd = box.y + box.height - 1;
  const xEnd = box.x + box.width - 1;

  for (let py = box.y; py <= yEnd; py += 2) {
    let rowHits = 0;
    let firstX = -1;
    let lastX = -1;
    for (let px = box.x; px <= xEnd; px += 2) {
      if (colorDistAt(data, fw, px, py, fill) <= 18) {
        rowHits += 1;
        if (firstX === -1) firstX = px;
        lastX = px;
      }
    }
    if (rowHits >= 8) {
      if (firstX < coreLeft) coreLeft = firstX;
      if (lastX > coreRight) coreRight = lastX;
      if (py < coreTop) coreTop = py;
      if (py > coreBottom) coreBottom = py;
    }
  }

  // Refine right/bottom core bounds to exact pixel edge.
  if (coreRight > coreLeft && coreBottom > coreTop) {
    while (coreRight + 1 <= xEnd && colorDistAt(data, fw, coreRight + 1, Math.min(coreBottom, coreTop + 12), fill) <= 18) {
      coreRight += 1;
    }
    while (coreBottom + 1 <= yEnd && colorDistAt(data, fw, Math.min(coreRight, coreLeft + 12), coreBottom + 1, fill) <= 18) {
      coreBottom += 1;
    }
    while (coreLeft - 1 >= box.x && colorDistAt(data, fw, coreLeft - 1, Math.min(coreBottom, coreTop + 12), fill) <= 18) {
      coreLeft -= 1;
    }
    while (coreTop - 1 >= box.y && colorDistAt(data, fw, Math.min(coreRight, coreLeft + 12), coreTop - 1, fill) <= 18) {
      coreTop -= 1;
    }
  }

  const coreBox: BoundingBox =
    coreRight - coreLeft >= 56 && coreBottom - coreTop >= 36
      ? { x: coreLeft, y: coreTop, width: coreRight - coreLeft + 1, height: coreBottom - coreTop + 1 }
      : box;

  // Check drop shadow halo 2-3 px outside coreBox bottom and right edges.
  const cXEnd = coreBox.x + coreBox.width - 1;
  const cYEnd = coreBox.y + coreBox.height - 1;
  let shadowHits = 0;
  let shadowSamples = 0;
  if (cYEnd + 3 < frame.height) {
    const startX = coreBox.x + 8;
    const endX = cXEnd - 4;
    for (let px = startX; px <= endX; px += Math.max(2, Math.floor((endX - startX) / 14))) {
      const l = lumaOf(readRgb(data, fw, px, cYEnd + 3));
      if (l + 6 < parentLuma && l + 16 < fillLuma) shadowHits += 1;
      shadowSamples += 1;
    }
  }
  if (cXEnd + 3 < frame.width) {
    const startY = coreBox.y + 8;
    const endY = cYEnd - 4;
    for (let py = startY; py <= endY; py += Math.max(2, Math.floor((endY - startY) / 14))) {
      const l = lumaOf(readRgb(data, fw, cXEnd + 3, py));
      if (l + 6 < parentLuma && l + 16 < fillLuma) shadowHits += 1;
      shadowSamples += 1;
    }
  }

  if (shadowSamples >= 4 && shadowHits / shadowSamples >= 0.5) {
    return { bounds: coreBox, trimmedElevation: 0.92 };
  }
  return { bounds: box, trimmedElevation: 0 };
}

function findComponentsInRect(
  frame: RgbaFrame,
  rect: BoundingBox,
  bgColor: ClientRgbColor,
  colorThreshold: number,
  scale: 1 | 2,
  minSide: number,
  minArea: number,
  isNested: boolean
): BoundingBox[] {
  const data = frame.data;
  const fw = frame.width;
  const inset = isNested ? 3 : 0;
  const x0 = Math.max(0, rect.x + inset);
  const y0 = Math.max(0, rect.y + inset);
  const x1 = Math.min(fw, rect.x + rect.width - inset);
  const y1 = Math.min(frame.height, rect.y + rect.height - inset);
  if (x1 - x0 < minSide || y1 - y0 < minSide) return [];

  const gw = Math.ceil((x1 - x0) / scale);
  const gh = Math.ceil((y1 - y0) / scale);
  const total = gw * gh;
  const mask = new Uint8Array(total);
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);

  for (let gy = 0; gy < gh; gy += 1) {
    const py = Math.min(y1 - 1, y0 + gy * scale);
    const rowOff = gy * gw;
    for (let gx = 0; gx < gw; gx += 1) {
      const px = Math.min(x1 - 1, x0 + gx * scale);
      if (colorDistAt(data, fw, px, py, bgColor) >= colorThreshold) {
        mask[rowOff + gx] = 1;
      }
    }
  }

  const boxes: BoundingBox[] = [];
  for (let start = 0; start < total; start += 1) {
    if (mask[start] === 0 || visited[start] !== 0) continue;
    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    visited[start] = 1;

    let minGx = start % gw;
    let maxGx = minGx;
    let minGy = (start - minGx) / gw;
    let maxGy = minGy;

    while (head < tail) {
      const idx = queue[head++]!;
      const gx = idx % gw;
      const gy = (idx - gx) / gw;
      if (gx < minGx) minGx = gx;
      if (gx > maxGx) maxGx = gx;
      if (gy < minGy) minGy = gy;
      if (gy > maxGy) maxGy = gy;

      if (gx > 0 && mask[idx - 1] !== 0 && visited[idx - 1] === 0) {
        visited[idx - 1] = 1;
        queue[tail++] = idx - 1;
      }
      if (gx + 1 < gw && mask[idx + 1] !== 0 && visited[idx + 1] === 0) {
        visited[idx + 1] = 1;
        queue[tail++] = idx + 1;
      }
      if (gy > 0 && mask[idx - gw] !== 0 && visited[idx - gw] === 0) {
        visited[idx - gw] = 1;
        queue[tail++] = idx - gw;
      }
      if (gy + 1 < gh && mask[idx + gw] !== 0 && visited[idx + gw] === 0) {
        visited[idx + gw] = 1;
        queue[tail++] = idx + gw;
      }
    }

    const rawLeft = Math.max(x0, x0 + minGx * scale);
    const rawTop = Math.max(y0, y0 + minGy * scale);
    const rawRight = Math.min(x1, x0 + (maxGx + 1) * scale);
    const rawBottom = Math.min(y1, y0 + (maxGy + 1) * scale);
    const refined = refineComponentBounds(
      data, fw, x0, y0, x1, y1, rawLeft, rawTop, rawRight, rawBottom, bgColor, colorThreshold, scale
    );
    if (refined.width < minSide || refined.height < minSide || refined.width * refined.height < minArea) continue;
    if (isNested && refined.width >= rect.width - 10 && refined.height >= rect.height - 10) continue;
    boxes.push(refined);
  }

  return boxes;
}

/**
 * Extracts hierarchical visual regions strictly within `dirtyRects` (pixel-only, zero DOM).
 * Runs iterative connected-component labeling recursively inside container regions,
 * then classifies Tier 1 symbolic attributes and computes Tier 2 `vproto:<12hex>` IDs.
 */
export function extractRegionsInRects(
  frame: RgbaFrame,
  dirtyRects: readonly BoundingBox[],
  options: RegionExtractorOptions = {}
): readonly ExtractedVisualRegion[] {
  if (dirtyRects.length === 0) return [];
  const colorThreshold = options.colorThreshold ?? DEFAULT_COLOR_THRESHOLD;
  const minSide = options.minRegionSide ?? DEFAULT_MIN_REGION_SIDE;
  const minArea = options.minRegionArea ?? DEFAULT_MIN_REGION_AREA;
  const maskScale = options.maskScale ?? DEFAULT_MASK_SCALE;
  const maxNestDepth = options.maxNestDepth ?? DEFAULT_MAX_NEST_DEPTH;
  const frameArea = frame.width * frame.height;
  const rootBg = estimateDominantColor(frame, { x: 0, y: 0, width: frame.width, height: frame.height }, true);

  let seq = 0;
  const allRaw: RawBox[] = [];
  const rawElevation = new Map<string, number>();

  function expandBox(box: BoundingBox, parentTempId: string | undefined, parentBg: ClientRgbColor, depth: number): RawBox {
    const shadowTrim =
      parentTempId === undefined ? detectAndTrimShadow(frame, box, parentBg) : { bounds: box, trimmedElevation: 0 };
    const cleanBox = shadowTrim.bounds;
    const tempId = `r_${String(seq++)}`;
    const node: RawBox = {
      tempId,
      bounds: cleanBox,
      ...(parentTempId !== undefined ? { parentTempId } : {}),
      localBg: parentBg,
      children: []
    };
    rawElevation.set(tempId, shadowTrim.trimmedElevation);
    allRaw.push(node);

    if (depth < maxNestDepth && cleanBox.width >= 48 && cleanBox.height >= 36) {
      const innerBg = estimateDominantColor(frame, cleanBox, false);
      const childScale: 1 | 2 = cleanBox.width * cleanBox.height <= 90_000 ? 1 : maskScale;
      const childBoxes = findComponentsInRect(
        frame, cleanBox, innerBg, colorThreshold, childScale, minSide, minArea, true
      );
      for (const childBox of childBoxes) {
        node.children.push(expandBox(childBox, tempId, innerBg, depth + 1));
      }
    }
    return node;
  }

  for (const rect of dirtyRects) {
    const clamped: BoundingBox = {
      x: Math.max(0, Math.min(frame.width - 1, rect.x)),
      y: Math.max(0, Math.min(frame.height - 1, rect.y)),
      width: Math.max(0, Math.min(frame.width - rect.x, rect.width)),
      height: Math.max(0, Math.min(frame.height - rect.y, rect.height))
    };
    if (clamped.width < minSide || clamped.height < minSide) continue;
    const scale: 1 | 2 = clamped.width * clamped.height <= 80_000 ? 1 : maskScale;
    const topBoxes = findComponentsInRect(
      frame, clamped, rootBg, colorThreshold, scale, minSide, minArea, false
    );
    for (const box of topBoxes) {
      expandBox(box, undefined, rootBg, 0);
    }
  }

  const results: ExtractedVisualRegion[] = [];
  for (const raw of allRaw) {
    const metrics = measureRegionMetrics(frame, raw.bounds, raw.localBg);
    const elevationScore = Math.max(metrics.elevationScore, rawElevation.get(raw.tempId) ?? 0);
    const borderStyle: BorderStyle = elevationScore >= 0.8 ? "shadowed_elevated" : metrics.borderStyle;
    const aspectBucket = classifyAspect(raw.bounds.width, raw.bounds.height);
    const sizeBucket = classifySize(raw.bounds.width * raw.bounds.height, frameArea);
    const textBearing = metrics.textStripeDensity >= 0.045;
    const contrastPolarity = classifyContrastPolarity(
      metrics.fillColor, metrics.meanColor, raw.localBg, borderStyle === "solid_border", metrics.isFilledInterior
    );
    const shapeClass = classifyShapeClass({
      bounds: raw.bounds,
      aspectBucket,
      sizeBucket,
      borderStyle,
      contrastPolarity,
      textBearing,
      hasIconCue: metrics.hasIconCue,
      isFilledInterior: metrics.isFilledInterior,
      elevationScore,
      childCount: raw.children.length
    });
    const { depthLayer, depthBucket } = depthLayerAndBucket(shapeClass, elevationScore);
    const proto = computeVisualPrototype({
      frame,
      bounds: raw.bounds,
      meanColor: metrics.meanColor,
      shapeClass,
      aspectBucket,
      contrastPolarity,
      borderStyle,
      textBearing,
      hasIconCue: metrics.hasIconCue
    });

    results.push({
      tempId: raw.tempId,
      bounds: raw.bounds,
      ...(raw.parentTempId !== undefined ? { parentTempId: raw.parentTempId } : {}),
      attributes: {
        shapeClass,
        aspectBucket,
        sizeBucket,
        contrastPolarity,
        borderStyle,
        textBearing,
        hasIconCue: metrics.hasIconCue,
        depthLayer,
        depthBucket,
        referenceFrame: "world_stationary",
        vprotoId: proto.vprotoId
      },
      signature: proto.signature,
      elevationScore,
      localBackground: raw.localBg,
      edgeDensity: metrics.edgeDensity,
      textStripeDensity: metrics.textStripeDensity,
      isFilledInterior: metrics.isFilledInterior
    });
  }

  return results;
}

/** Convenience helper running hierarchical region extraction across the full frame. */
export function extractFrameRegions(
  frame: RgbaFrame,
  options: RegionExtractorOptions = {}
): readonly ExtractedVisualRegion[] {
  return extractRegionsInRects(frame, [{ x: 0, y: 0, width: frame.width, height: frame.height }], options);
}
