import type {
  AspectBucket,
  BorderStyle,
  BoundingBox,
  ClientRgbColor,
  ClientVisualSignature,
  ContrastPolarity,
  RgbaFrame,
  VisualShapeClass
} from "./types.ts";

const FNV_OFFSET_A = 0x811c9dc5;
const FNV_PRIME_A = 0x01000193;
const FNV_OFFSET_B = 0x9e3779b9;
const FNV_PRIME_B = 0x85ebca6b;
const EDGE_BIN_COUNT = 8;

function pixelLuma(data: Uint8Array, frameWidth: number, x: number, y: number): number {
  const off = (y * frameWidth + x) << 2;
  return (77 * data[off]! + 150 * data[off + 1]! + 29 * data[off + 2]!) >>> 8;
}

function hashStep(state: number, value: number, prime: number): number {
  return Math.imul(state ^ (value >>> 0), prime) >>> 0;
}

function hashString(state: number, text: string, prime: number): number {
  let h = state;
  for (let i = 0; i < text.length; i += 1) {
    h = hashStep(h, text.charCodeAt(i), prime);
  }
  return h;
}

function quantizeColorBuckets(color: ClientRgbColor): {
  readonly lumaBucket: number;
  readonly chromaBucket: number;
} {
  const luma = (77 * color.r + 150 * color.g + 29 * color.b) >>> 8;
  const lumaBucket = Math.min(7, luma >>> 5);
  const maxC = Math.max(color.r, color.g, color.b);
  const minC = Math.min(color.r, color.g, color.b);
  const sat = maxC - minC;
  if (sat < 22) {
    return { lumaBucket, chromaBucket: 0 };
  }
  // 3 coarse chromatic hue sectors (warm / green-mid / cool) separated from neutral.
  let chromaBucket = 1;
  if (color.g >= color.r && color.g >= color.b) chromaBucket = 2;
  else if (color.b >= color.r && color.b >= color.g) chromaBucket = 3;
  return { lumaBucket, chromaBucket };
}

function popcount32(value: number): number {
  let v = value >>> 0;
  v -= (v >>> 1) & 0x55555555;
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
  return (((v + (v >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

/** Input traits combined with pixel dHash + edge histogram to produce a compact `vproto:<12hex>` ID. */
export type VisualPrototypeInput = {
  readonly frame: RgbaFrame;
  readonly bounds: BoundingBox;
  readonly meanColor: ClientRgbColor;
  readonly shapeClass: VisualShapeClass;
  readonly aspectBucket: AspectBucket;
  readonly contrastPolarity: ContrastPolarity;
  readonly borderStyle: BorderStyle;
  readonly textBearing: boolean;
  readonly hasIconCue: boolean;
};

/**
 * Tier 2 deterministic visual prototype generator:
 * - Produces a compact `vproto:<12hex>` ID (`~40 B` as a `.fxkm` concept).
 * - Keeps raw 64-bit dHash and 8-bin edge-orientation histogram strictly client-side on `signature`.
 */
export function computeVisualPrototype(input: VisualPrototypeInput): {
  readonly vprotoId: string;
  readonly signature: ClientVisualSignature;
} {
  const { frame, bounds } = input;
  const data = frame.data;
  const w = Math.max(1, bounds.width);
  const h = Math.max(1, bounds.height);
  const x0 = bounds.x;
  const y0 = bounds.y;
  const maxX = frame.width - 1;
  const maxY = frame.height - 1;

  // 9x8 luma grid -> 64-bit horizontal difference hash (dHash).
  let dHashHi = 0;
  let dHashLo = 0;
  for (let row = 0; row < 8; row += 1) {
    const sy = Math.min(maxY, Math.max(0, y0 + Math.floor(((row + 0.5) * h) / 8)));
    let prev = pixelLuma(data, frame.width, Math.min(maxX, Math.max(0, x0 + Math.floor((0.5 * w) / 9))), sy);
    for (let col = 1; col < 9; col += 1) {
      const sx = Math.min(maxX, Math.max(0, x0 + Math.floor(((col + 0.5) * w) / 9)));
      const curr = pixelLuma(data, frame.width, sx, sy);
      const bitIndex = row * 8 + (col - 1);
      if (curr > prev) {
        if (bitIndex < 32) dHashLo = (dHashLo | (1 << bitIndex)) >>> 0;
        else dHashHi = (dHashHi | (1 << (bitIndex - 32))) >>> 0;
      }
      prev = curr;
    }
  }

  // 8-bin quantized edge-orientation histogram across a sparse 10x10 interior grid.
  const bins = new Float64Array(EDGE_BIN_COUNT);
  let totalWeight = 0;
  const stepsX = Math.min(10, Math.max(3, w - 2));
  const stepsY = Math.min(10, Math.max(3, h - 2));
  for (let gyIdx = 0; gyIdx < stepsY; gyIdx += 1) {
    const py = Math.min(maxY - 1, Math.max(1, y0 + 1 + Math.floor(((gyIdx + 0.5) * Math.max(1, h - 2)) / stepsY)));
    for (let gxIdx = 0; gxIdx < stepsX; gxIdx += 1) {
      const px = Math.min(maxX - 1, Math.max(1, x0 + 1 + Math.floor(((gxIdx + 0.5) * Math.max(1, w - 2)) / stepsX)));
      const gx = pixelLuma(data, frame.width, px + 1, py) - pixelLuma(data, frame.width, px - 1, py);
      const gy = pixelLuma(data, frame.width, px, py + 1) - pixelLuma(data, frame.width, px, py - 1);
      const mag = Math.abs(gx) + Math.abs(gy);
      if (mag < 24) continue;
      let angle = Math.atan2(gy, gx);
      if (angle < 0) angle += Math.PI * 2;
      const bin = Math.min(EDGE_BIN_COUNT - 1, Math.floor((angle / (Math.PI * 2)) * EDGE_BIN_COUNT));
      bins[bin] = (bins[bin] ?? 0) + mag;
      totalWeight += mag;
    }
  }

  const edgeBins: number[] = [];
  for (let i = 0; i < EDGE_BIN_COUNT; i += 1) {
    edgeBins.push(totalWeight > 0 ? Math.min(7, Math.round((bins[i]! / totalWeight) * 7)) : 0);
  }

  const { lumaBucket, chromaBucket } = quantizeColorBuckets(input.meanColor);

  // Mix structural buckets + quantized edge bins + color buckets into a deterministic 12-hex vproto ID.
  // Deliberately omits raw pixel coordinates so identical controls produce stable prototypes across layouts.
  let hA = FNV_OFFSET_A;
  let hB = FNV_OFFSET_B;
  const traits = [
    input.shapeClass,
    input.aspectBucket,
    input.contrastPolarity,
    input.borderStyle,
    input.textBearing ? "T" : "F",
    input.hasIconCue ? "I" : "F"
  ].join("|");
  hA = hashString(hA, traits, FNV_PRIME_A);
  hB = hashString(hB, traits, FNV_PRIME_B);
  hA = hashStep(hA, (lumaBucket << 2) | chromaBucket, FNV_PRIME_A);
  hB = hashStep(hB, (chromaBucket << 3) | lumaBucket, FNV_PRIME_B);

  for (let i = 0; i < EDGE_BIN_COUNT; i += 1) {
    const q = edgeBins[i]! >>> 1;
    hA = hashStep(hA, q, FNV_PRIME_A);
    hB = hashStep(hB, edgeBins[i]!, FNV_PRIME_B);
  }

  // Mix coarse dHash byte density so structurally distinct graphics separate cleanly.
  const densityLo = popcount32(dHashLo) >>> 2;
  const densityHi = popcount32(dHashHi) >>> 2;
  hA = hashStep(hA, (densityHi << 4) | densityLo, FNV_PRIME_A);
  hB = hashStep(hB, (densityLo << 4) | densityHi, FNV_PRIME_B);

  const hexA = (hA >>> 0).toString(16).padStart(8, "0");
  const hexB = ((hB >>> 0) & 0xffff).toString(16).padStart(4, "0");
  return {
    vprotoId: `vproto:${hexA}${hexB}`,
    signature: {
      dHashHi,
      dHashLo,
      edgeBins,
      meanColor: input.meanColor,
      lumaBucket,
      chromaBucket
    }
  };
}

/** Fast client-only visual prototype similarity in `[0, 1]` using dHash Hamming + edge L1 + RGB delta. */
export function prototypeSimilarity(a: ClientVisualSignature, b: ClientVisualSignature): number {
  const hamming = popcount32(a.dHashLo ^ b.dHashLo) + popcount32(a.dHashHi ^ b.dHashHi);
  const dHashSim = 1 - hamming / 64;

  let edgeDiff = 0;
  const bins = Math.min(a.edgeBins.length, b.edgeBins.length);
  for (let i = 0; i < bins; i += 1) {
    edgeDiff += Math.abs((a.edgeBins[i] ?? 0) - (b.edgeBins[i] ?? 0));
  }
  const edgeSim = bins > 0 ? 1 - edgeDiff / (bins * 7) : 1;

  const colorDist =
    (Math.abs(a.meanColor.r - b.meanColor.r) +
      Math.abs(a.meanColor.g - b.meanColor.g) +
      Math.abs(a.meanColor.b - b.meanColor.b)) /
    (255 * 3);
  const colorSim = 1 - colorDist;

  return Math.max(0, Math.min(1, dHashSim * 0.4 + edgeSim * 0.3 + colorSim * 0.3));
}
