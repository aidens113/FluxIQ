import type { DepthBucket } from "@fluxiq/contracts/connections";
import type {
  AspectBucket,
  BorderStyle,
  BoundingBox,
  ClientRgbColor,
  ContrastPolarity,
  DepthLayer,
  RgbaFrame,
  SizeBucket,
  VisualShapeClass
} from "./types.ts";

/** Reads RGB channels at integer pixel coordinate `(x, y)`. */
export function readRgb(data: Uint8Array, frameW: number, x: number, y: number): ClientRgbColor {
  const off = (y * frameW + x) << 2;
  return { r: data[off]!, g: data[off + 1]!, b: data[off + 2]! };
}

/** Fast integer BT.601 luma approximation in `[0, 255]`. */
export function lumaOf(color: ClientRgbColor): number {
  return (77 * color.r + 150 * color.g + 29 * color.b) >>> 8;
}

/** Manhattan RGB color distance in `[0, 765]`. */
export function colorDist(a: ClientRgbColor, b: ClientRgbColor): number {
  return Math.abs(a.r - b.r) + Math.abs(a.g - b.g) + Math.abs(a.b - b.b);
}

/** Manhattan RGB distance from pixel `(x, y)` to `ref`. */
export function colorDistAt(data: Uint8Array, frameW: number, x: number, y: number, ref: ClientRgbColor): number {
  const off = (y * frameW + x) << 2;
  return (
    Math.abs(data[off]! - ref.r) +
    Math.abs(data[off + 1]! - ref.g) +
    Math.abs(data[off + 2]! - ref.b)
  );
}

/** Estimates dominant flat surface color via 16-level quantized RGB mode sampling. */
export function estimateDominantColor(frame: RgbaFrame, rect: BoundingBox, preferBorder: boolean): ClientRgbColor {
  const counts = new Map<number, { count: number; rSum: number; gSum: number; bSum: number }>();
  const data = frame.data;
  const fw = frame.width;
  const xEnd = Math.min(fw - 1, rect.x + rect.width - 1);
  const yEnd = Math.min(frame.height - 1, rect.y + rect.height - 1);
  const stepX = Math.max(1, Math.floor(rect.width / 16));
  const stepY = Math.max(1, Math.floor(rect.height / 16));

  const record = (x: number, y: number): void => {
    const off = (y * fw + x) << 2;
    const r = data[off]!;
    const g = data[off + 1]!;
    const b = data[off + 2]!;
    const key = ((r >>> 4) << 8) | ((g >>> 4) << 4) | (b >>> 4);
    const entry = counts.get(key);
    if (entry !== undefined) {
      entry.count += 1;
      entry.rSum += r;
      entry.gSum += g;
      entry.bSum += b;
    } else {
      counts.set(key, { count: 1, rSum: r, gSum: g, bSum: b });
    }
  };

  if (preferBorder) {
    for (let x = rect.x; x <= xEnd; x += stepX) {
      record(x, rect.y);
      record(x, yEnd);
    }
    for (let y = rect.y; y <= yEnd; y += stepY) {
      record(rect.x, y);
      record(xEnd, y);
    }
  } else {
    const padX = Math.min(6, Math.floor(rect.width * 0.1));
    const padY = Math.min(6, Math.floor(rect.height * 0.1));
    for (let y = rect.y + padY; y <= yEnd - padY; y += stepY) {
      for (let x = rect.x + padX; x <= xEnd - padX; x += stepX) {
        record(x, y);
      }
    }
  }

  let best = { count: 0, rSum: 0, gSum: 0, bSum: 0 };
  for (const entry of counts.values()) {
    if (entry.count > best.count) best = entry;
  }
  if (best.count === 0) return readRgb(data, fw, Math.max(0, rect.x), Math.max(0, rect.y));
  return {
    r: Math.round(best.rSum / best.count),
    g: Math.round(best.gSum / best.count),
    b: Math.round(best.bSum / best.count)
  };
}

/** Classifies width/height ratio into coarse qualitative aspect buckets. */
export function classifyAspect(width: number, height: number): AspectBucket {
  const ratio = width / Math.max(1, height);
  if (ratio > 3.2) return "banner";
  if (ratio > 1.35) return "wide";
  if (ratio < 0.75) return "tall";
  return "square";
}

/** Classifies pixel area relative to frame area into coarse size buckets. */
export function classifySize(area: number, frameArea: number): SizeBucket {
  const ratio = area / Math.max(1, frameArea);
  if (ratio >= 0.25) return "huge";
  if (ratio >= 0.06) return "large";
  if (ratio >= 0.015) return "medium";
  if (ratio >= 0.0008) return "small";
  return "tiny";
}

/** Photometric and texture metrics measured strictly client-side from RGBA pixels. */
export type RegionVisualMetrics = {
  readonly meanColor: ClientRgbColor;
  readonly fillColor: ClientRgbColor;
  readonly isFilledInterior: boolean;
  readonly borderStyle: BorderStyle;
  readonly elevationScore: number;
  readonly textStripeDensity: number;
  readonly edgeDensity: number;
  readonly hasIconCue: boolean;
};

/** Measures fill, border curvature, drop-shadow halo, text stripe density, and icon edge cues. */
export function measureRegionMetrics(
  frame: RgbaFrame,
  bounds: BoundingBox,
  parentBg: ClientRgbColor
): RegionVisualMetrics {
  const data = frame.data;
  const fw = frame.width;
  const fh = frame.height;
  const { x, y, width: w, height: h } = bounds;
  const xEnd = Math.min(fw - 1, x + w - 1);
  const yEnd = Math.min(fh - 1, y + h - 1);

  let rSum = 0;
  let gSum = 0;
  let bSum = 0;
  let count = 0;
  const stepX = Math.max(1, Math.floor(w / 10));
  const stepY = Math.max(1, Math.floor(h / 10));
  const insetX = Math.max(1, Math.min(4, Math.floor(w * 0.15)));
  const insetY = Math.max(1, Math.min(4, Math.floor(h * 0.15)));
  for (let py = y + insetY; py <= yEnd - insetY; py += stepY) {
    for (let px = x + insetX; px <= xEnd - insetX; px += stepX) {
      const off = (py * fw + px) << 2;
      rSum += data[off]!;
      gSum += data[off + 1]!;
      bSum += data[off + 2]!;
      count += 1;
    }
  }
  const meanColor: ClientRgbColor =
    count > 0
      ? { r: Math.round(rSum / count), g: Math.round(gSum / count), b: Math.round(bSum / count) }
      : readRgb(data, fw, Math.floor((x + xEnd) / 2), Math.floor((y + yEnd) / 2));

  const fillColor = estimateDominantColor(frame, bounds, false);
  const isFilledInterior = colorDist(fillColor, parentBg) >= 18;

  const c0 = colorDistAt(data, fw, x, y, parentBg);
  const c1 = colorDistAt(data, fw, xEnd, y, parentBg);
  const c2 = colorDistAt(data, fw, x, yEnd, parentBg);
  const c3 = colorDistAt(data, fw, xEnd, yEnd, parentBg);
  const midTop = colorDistAt(data, fw, Math.floor((x + xEnd) / 2), y, parentBg);
  const midBot = colorDistAt(data, fw, Math.floor((x + xEnd) / 2), yEnd, parentBg);
  const midLeft = colorDistAt(data, fw, x, Math.floor((y + yEnd) / 2), parentBg);
  const midRight = colorDistAt(data, fw, xEnd, Math.floor((y + yEnd) / 2), parentBg);
  const cornersMatchParent =
    (c0 < 18 ? 1 : 0) + (c1 < 18 ? 1 : 0) + (c2 < 18 ? 1 : 0) + (c3 < 18 ? 1 : 0);
  const edgesVisible =
    (midTop >= 18 ? 1 : 0) + (midBot >= 18 ? 1 : 0) + (midLeft >= 18 ? 1 : 0) + (midRight >= 18 ? 1 : 0);
  const isRounded = cornersMatchParent >= 3 && edgesVisible >= 3;

  let elevationScore = 0;
  const parentLuma = lumaOf(parentBg);
  let shadowHits = 0;
  let shadowSamples = 0;
  const outerOffset = 3;
  if (yEnd + outerOffset < fh) {
    for (let px = x + 6; px < xEnd - 4; px += Math.max(2, Math.floor(w / 12))) {
      const sLuma = lumaOf(readRgb(data, fw, px, yEnd + outerOffset));
      const farLuma = yEnd + 10 < fh ? lumaOf(readRgb(data, fw, px, yEnd + 10)) : parentLuma;
      if (sLuma + 10 < Math.max(parentLuma, farLuma)) shadowHits += 1;
      shadowSamples += 1;
    }
  }
  if (xEnd + outerOffset < fw) {
    for (let py = y + 6; py < yEnd - 4; py += Math.max(2, Math.floor(h / 12))) {
      const sLuma = lumaOf(readRgb(data, fw, xEnd + outerOffset, py));
      const farLuma = xEnd + 10 < fw ? lumaOf(readRgb(data, fw, xEnd + 10, py)) : parentLuma;
      if (sLuma + 10 < Math.max(parentLuma, farLuma)) shadowHits += 1;
      shadowSamples += 1;
    }
  }
  if (shadowSamples >= 4 && shadowHits / shadowSamples >= 0.5) {
    elevationScore = 0.8 + 0.2 * (shadowHits / shadowSamples);
  }

  const borderEdgeDist =
    (colorDistAt(data, fw, Math.floor((x + xEnd) / 2), y, fillColor) +
      colorDistAt(data, fw, Math.floor((x + xEnd) / 2), yEnd, fillColor) +
      colorDistAt(data, fw, x, Math.floor((y + yEnd) / 2), fillColor) +
      colorDistAt(data, fw, xEnd, Math.floor((y + yEnd) / 2), fillColor)) /
    4;
  const borderInnerDist =
    (colorDistAt(data, fw, Math.floor((x + xEnd) / 2), Math.min(yEnd, y + 1), fillColor) +
      colorDistAt(data, fw, Math.min(xEnd, x + 1), Math.floor((y + yEnd) / 2), fillColor)) /
    2;
  const hasSolidBorder = borderEdgeDist >= 26 || borderInnerDist >= 26;

  const borderStyle: BorderStyle =
    elevationScore >= 0.8
      ? "shadowed_elevated"
      : isRounded
        ? "rounded_box"
        : hasSolidBorder
          ? "solid_border"
          : "borderless";

  let textTransitionsPeak = 0;
  const bandRows = [0.38, 0.5, 0.62];
  const xScanStart = x + Math.min(4, Math.floor(w * 0.08));
  const xScanEnd = xEnd - Math.min(4, Math.floor(w * 0.08));
  const scanWidth = Math.max(1, xScanEnd - xScanStart);
  for (const frac of bandRows) {
    const sy = Math.min(yEnd, Math.max(y, y + Math.floor(h * frac)));
    let transitions = 0;
    let prevL = lumaOf(readRgb(data, fw, xScanStart, sy));
    for (let px = xScanStart + 1; px <= xScanEnd; px += 1) {
      const currL = lumaOf(readRgb(data, fw, px, sy));
      if (Math.abs(currL - prevL) >= 30) transitions += 1;
      prevL = currL;
    }
    if (transitions > textTransitionsPeak) textTransitionsPeak = transitions;
  }
  const textStripeDensity = textTransitionsPeak / scanWidth;

  let edgeHits = 0;
  let edgeChecks = 0;
  const eStepX = Math.max(1, Math.floor(w / 14));
  const eStepY = Math.max(1, Math.floor(h / 14));
  for (let py = y + 2; py < yEnd - 2; py += eStepY) {
    for (let px = x + 2; px < xEnd - 2; px += eStepX) {
      const c = readRgb(data, fw, px, py);
      const rPx = readRgb(data, fw, Math.min(xEnd, px + 1), py);
      const dPx = readRgb(data, fw, px, Math.min(yEnd, py + 1));
      if (colorDist(c, rPx) >= 32 || colorDist(c, dPx) >= 32) edgeHits += 1;
      edgeChecks += 1;
    }
  }
  const edgeDensity = edgeChecks > 0 ? edgeHits / edgeChecks : 0;
  const hasIconCue =
    edgeDensity >= 0.14 &&
    ((w / Math.max(1, h) >= 0.65 && w / Math.max(1, h) <= 1.45) ||
      (w >= 28 && textStripeDensity >= 0.04 && edgeDensity >= 0.18));

  return {
    meanColor,
    fillColor,
    isFilledInterior,
    borderStyle,
    elevationScore,
    textStripeDensity,
    edgeDensity,
    hasIconCue
  };
}

/** Classifies photometric contrast polarity relative to the parent surface. */
export function classifyContrastPolarity(
  fillColor: ClientRgbColor,
  meanColor: ClientRgbColor,
  parentBg: ClientRgbColor,
  hasSolidBorder: boolean,
  isFilledInterior: boolean
): ContrastPolarity {
  const parentLuma = lumaOf(parentBg);
  const fillLuma = lumaOf(fillColor);
  const meanLuma = lumaOf(meanColor);
  const sat = Math.max(fillColor.r, fillColor.g, fillColor.b) - Math.min(fillColor.r, fillColor.g, fillColor.b);
  const deltaLuma = Math.abs(fillLuma - parentLuma);
  const deltaChroma = colorDist(fillColor, parentBg);

  if (isFilledInterior && sat >= 55 && (deltaLuma >= 28 || deltaChroma >= 70)) return "high_contrast_cta";
  if (isFilledInterior && sat >= 35 && deltaLuma >= 18) return "accent_highlight";
  if (isFilledInterior && deltaLuma < 32 && sat < 26 && Math.abs(meanLuma - parentLuma) < 35 && !hasSolidBorder) {
    return "muted_inactive";
  }
  return fillLuma + 25 < parentLuma ? "light_on_dark" : "dark_on_light";
}

/** Classifies a region into its Tier 1 qualitative structural shape class. */
export function classifyShapeClass(params: {
  readonly bounds: BoundingBox;
  readonly aspectBucket: AspectBucket;
  readonly sizeBucket: SizeBucket;
  readonly borderStyle: BorderStyle;
  readonly contrastPolarity: ContrastPolarity;
  readonly textBearing: boolean;
  readonly hasIconCue: boolean;
  readonly isFilledInterior: boolean;
  readonly elevationScore: number;
  readonly childCount: number;
}): VisualShapeClass {
  const {
    bounds,
    aspectBucket,
    sizeBucket,
    borderStyle,
    contrastPolarity,
    textBearing,
    hasIconCue,
    isFilledInterior,
    elevationScore,
    childCount
  } = params;

  if (elevationScore >= 0.8 && (sizeBucket === "medium" || sizeBucket === "large") && childCount >= 1) {
    return "modal_overlay";
  }
  if (aspectBucket === "banner" && bounds.height <= 64 && childCount >= 1 && contrastPolarity !== "high_contrast_cta") {
    return "bar";
  }
  if (sizeBucket === "huge" || (sizeBucket === "large" && elevationScore < 0.8)) {
    return "panel";
  }
  if (
    !isFilledInterior &&
    (borderStyle === "solid_border" || borderStyle === "rounded_box") &&
    (aspectBucket === "wide" || aspectBucket === "banner") &&
    bounds.height >= 18 &&
    bounds.height <= 68 &&
    contrastPolarity !== "high_contrast_cta"
  ) {
    return "input_box";
  }
  if ((sizeBucket === "medium" || (sizeBucket === "small" && childCount >= 2)) && childCount >= 1 && contrastPolarity !== "high_contrast_cta") {
    return "card";
  }
  if (
    borderStyle === "rounded_box" &&
    (aspectBucket === "wide" || aspectBucket === "banner") &&
    bounds.height <= 46 &&
    (sizeBucket === "tiny" || sizeBucket === "small") &&
    (contrastPolarity === "high_contrast_cta" || contrastPolarity === "accent_highlight") &&
    !textBearing
  ) {
    return "badge";
  }
  if (
    (sizeBucket === "tiny" || (sizeBucket === "small" && bounds.width <= 68)) &&
    bounds.height <= 32 &&
    !textBearing &&
    (contrastPolarity === "accent_highlight" || contrastPolarity === "high_contrast_cta")
  ) {
    return "badge";
  }
  if (
    borderStyle === "rounded_box" &&
    (aspectBucket === "wide" || aspectBucket === "banner") &&
    bounds.height <= 54 &&
    (sizeBucket === "tiny" || sizeBucket === "small") &&
    (contrastPolarity === "high_contrast_cta" || contrastPolarity === "muted_inactive")
  ) {
    return "pill";
  }
  if (
    (contrastPolarity === "high_contrast_cta" || contrastPolarity === "muted_inactive") &&
    (sizeBucket === "tiny" || sizeBucket === "small") &&
    (aspectBucket === "wide" || aspectBucket === "banner" || aspectBucket === "square")
  ) {
    return "rect_button";
  }
  if (aspectBucket === "square" && (hasIconCue || sizeBucket === "tiny") && !textBearing) return "icon_tile";
  if (aspectBucket === "banner" && bounds.height <= 64) return "bar";
  if (sizeBucket === "medium" && contrastPolarity !== "high_contrast_cta") return "card";
  return "rect_button";
}

/** Maps region shape & elevation to Tier 1 `depthLayer` and Core `DepthBucket`. */
export function depthLayerAndBucket(
  shapeClass: VisualShapeClass,
  elevationScore: number
): { readonly depthLayer: DepthLayer; readonly depthBucket: DepthBucket } {
  if (shapeClass === "modal_overlay" || elevationScore >= 0.8 || shapeClass === "badge") {
    return { depthLayer: "foreground", depthBucket: "near" };
  }
  if (shapeClass === "panel") return { depthLayer: "background", depthBucket: "background" };
  return { depthLayer: "midground", depthBucket: "mid" };
}
