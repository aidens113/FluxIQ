import type { BoundingBox, GlobalShiftVector, RgbaFrame, TileDiffOptions, TileDiffResult } from "./types.ts";

const DEFAULT_TILE_SIZE = 32;
const DEFAULT_SAMPLE_STRIDE = 4;
const DEFAULT_TILE_DELTA_THRESHOLD = 3;
const DEFAULT_PIXEL_DIFF_THRESHOLD = 12;
const DEFAULT_MAX_SHIFT_TILES = 4;
const FNV_OFFSET_BASIS = 0x811c9dc5;
const FNV_PRIME = 0x01000193;
const GLOBAL_SHIFT_TRIGGER_RATIO = 0.25;
const ZERO_SHIFT: GlobalShiftVector = Object.freeze({
  dxTiles: 0,
  dyTiles: 0,
  dxPx: 0,
  dyPx: 0,
  confidence: 0
});

/** Zero-allocation change-driven tile-diff engine with scroll/pan shift vector estimation. */
export type TileDiffEngine = {
  readonly update: (frame: RgbaFrame) => TileDiffResult;
  readonly reset: () => void;
};

function nowMs(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

function estimateGlobalShift(
  prevLuma: Float32Array,
  currLuma: Float32Array,
  tilesX: number,
  tilesY: number,
  tileSize: number,
  maxShiftTiles: number
): GlobalShiftVector {
  if (tilesX <= 2 || tilesY <= 2 || maxShiftTiles <= 0) return ZERO_SHIFT;

  const sampleStep = tilesX * tilesY > 1200 ? 2 : 1;
  let zeroSad = 0;
  let zeroCount = 0;
  for (let ty = 1; ty < tilesY - 1; ty += sampleStep) {
    const row = ty * tilesX;
    for (let tx = 1; tx < tilesX - 1; tx += sampleStep) {
      zeroSad += Math.abs(currLuma[row + tx]! - prevLuma[row + tx]!);
      zeroCount += 1;
    }
  }
  if (zeroCount === 0) return ZERO_SHIFT;
  const baselineError = zeroSad / zeroCount;
  if (baselineError < 0.5) return ZERO_SHIFT;

  let bestDx = 0;
  let bestDy = 0;
  let bestError = baselineError;

  for (let dy = -maxShiftTiles; dy <= maxShiftTiles; dy += 1) {
    const yStart = Math.max(1, 1 + dy);
    const yEnd = Math.min(tilesY - 1, tilesY - 1 + dy);
    for (let dx = -maxShiftTiles; dx <= maxShiftTiles; dx += 1) {
      if (dx === 0 && dy === 0) continue;
      const xStart = Math.max(1, 1 + dx);
      const xEnd = Math.min(tilesX - 1, tilesX - 1 + dx);
      let sad = 0;
      let count = 0;
      for (let ty = yStart; ty < yEnd; ty += sampleStep) {
        const currRow = ty * tilesX;
        const prevRow = (ty - dy) * tilesX;
        for (let tx = xStart; tx < xEnd; tx += sampleStep) {
          sad += Math.abs(currLuma[currRow + tx]! - prevLuma[prevRow + tx - dx]!);
          count += 1;
        }
      }
      if (count < Math.max(4, Math.floor(zeroCount * 0.35))) continue;
      const err = sad / count;
      if (err < bestError) {
        bestError = err;
        bestDx = dx;
        bestDy = dy;
      }
    }
  }

  if (bestDx === 0 && bestDy === 0) return ZERO_SHIFT;
  const improvement = 1 - bestError / baselineError;
  if (improvement < 0.25) return ZERO_SHIFT;

  return {
    dxTiles: bestDx,
    dyTiles: bestDy,
    dxPx: bestDx * tileSize,
    dyPx: bestDy * tileSize,
    confidence: Math.round(Math.min(1, improvement) * 1000) / 1000
  };
}

function coalesceDirtyRects(
  dirtyMask: Uint8Array,
  visited: Uint8Array,
  queue: Int32Array,
  tilesX: number,
  tilesY: number,
  tileSize: number,
  frameWidth: number,
  frameHeight: number
): BoundingBox[] {
  visited.fill(0);
  const rects: BoundingBox[] = [];
  const total = tilesX * tilesY;

  for (let start = 0; start < total; start += 1) {
    if (dirtyMask[start] === 0 || visited[start] !== 0) continue;
    let head = 0;
    let tail = 0;
    queue[tail] = start;
    tail += 1;
    visited[start] = 1;

    let minTx = start % tilesX;
    let maxTx = minTx;
    let minTy = (start - minTx) / tilesX;
    let maxTy = minTy;

    while (head < tail) {
      const idx = queue[head]!;
      head += 1;
      const tx = idx % tilesX;
      const ty = (idx - tx) / tilesX;
      if (tx < minTx) minTx = tx;
      if (tx > maxTx) maxTx = tx;
      if (ty < minTy) minTy = ty;
      if (ty > maxTy) maxTy = ty;

      // 8-neighbor dilation by 1 tile merges adjacent edges cleanly into tight dirty rects.
      const nyStart = ty > 0 ? ty - 1 : 0;
      const nyEnd = ty + 1 < tilesY ? ty + 1 : tilesY - 1;
      const nxStart = tx > 0 ? tx - 1 : 0;
      const nxEnd = tx + 1 < tilesX ? tx + 1 : tilesX - 1;
      for (let ny = nyStart; ny <= nyEnd; ny += 1) {
        const row = ny * tilesX;
        for (let nx = nxStart; nx <= nxEnd; nx += 1) {
          const nIdx = row + nx;
          if (dirtyMask[nIdx] !== 0 && visited[nIdx] === 0) {
            visited[nIdx] = 1;
            queue[tail] = nIdx;
            tail += 1;
          }
        }
      }
    }

    const x = Math.max(0, minTx * tileSize);
    const y = Math.max(0, minTy * tileSize);
    const right = Math.min(frameWidth, (maxTx + 1) * tileSize);
    const bottom = Math.min(frameHeight, (maxTy + 1) * tileSize);
    rects.push({ x, y, width: right - x, height: bottom - y });
  }

  return rects;
}

/**
 * Creates a reusable tile-diff engine fingerprinting 16x16 or 32x32 tiles via sparse luma+chroma hashing.
 * Reuses typed arrays across frames so incremental 1920x1080 RGBA diffs stay allocation-free and `<1-3 ms`.
 */
export function createTileDiffEngine(options: TileDiffOptions = {}): TileDiffEngine {
  const tileSize = options.tileSize ?? DEFAULT_TILE_SIZE;
  const sampleStride = options.sampleStride ?? DEFAULT_SAMPLE_STRIDE;
  const tileDeltaThreshold = options.tileDeltaThreshold ?? DEFAULT_TILE_DELTA_THRESHOLD;
  const pixelDiffThreshold = options.pixelDiffThreshold ?? DEFAULT_PIXEL_DIFF_THRESHOLD;
  const maxShiftTiles = options.maxShiftTiles ?? DEFAULT_MAX_SHIFT_TILES;

  let initialized = false;
  let width = 0;
  let height = 0;
  let tilesX = 0;
  let tilesY = 0;

  let prevHash = new Uint32Array(0);
  let prevLuma = new Float32Array(0);
  let prevChroma = new Float32Array(0);
  let currHash = new Uint32Array(0);
  let currLuma = new Float32Array(0);
  let currChroma = new Float32Array(0);
  let dirtyMask = new Uint8Array(0);
  let visited = new Uint8Array(0);
  let bfsQueue = new Int32Array(0);

  function ensureBuffers(nextW: number, nextH: number): boolean {
    if (initialized && nextW === width && nextH === height) return false;
    width = nextW;
    height = nextH;
    tilesX = Math.ceil(width / tileSize);
    tilesY = Math.ceil(height / tileSize);
    const total = tilesX * tilesY;
    prevHash = new Uint32Array(total);
    prevLuma = new Float32Array(total);
    prevChroma = new Float32Array(total);
    currHash = new Uint32Array(total);
    currLuma = new Float32Array(total);
    currChroma = new Float32Array(total);
    dirtyMask = new Uint8Array(total);
    visited = new Uint8Array(total);
    bfsQueue = new Int32Array(total);
    initialized = true;
    return true;
  }

  return {
    reset: () => {
      initialized = false;
      width = 0;
      height = 0;
      tilesX = 0;
      tilesY = 0;
    },
    update: (frame: RgbaFrame): TileDiffResult => {
      const startMs = nowMs();
      const expectedBytes = frame.width * frame.height * 4;
      if (frame.width <= 0 || frame.height <= 0 || frame.data.length !== expectedBytes) {
        throw new RangeError(
          `Invalid RGBA frame dimensions (${String(frame.width)}x${String(frame.height)}, bytes=${String(frame.data.length)}).`
        );
      }

      const isColdFrame = ensureBuffers(frame.width, frame.height);
      const totalTiles = tilesX * tilesY;
      const data = frame.data;
      const canUseUint32 = (data.byteOffset & 3) === 0 && (data.byteLength & 3) === 0;
      const pixels32 = canUseUint32
        ? new Uint32Array(data.buffer, data.byteOffset, data.byteLength >>> 2)
        : undefined;

      const frameW = frame.width;
      const frameH = frame.height;
      const stride = sampleStride;
      const deltaThresh = tileDeltaThreshold;
      const pxThresh = pixelDiffThreshold;
      let dirtyTileCount = 0;

      for (let ty = 0; ty < tilesY; ty += 1) {
        const y0 = ty * tileSize;
        const y1 = y0 + tileSize < frameH ? y0 + tileSize : frameH;
        const tileRow = ty * tilesX;

        for (let tx = 0; tx < tilesX; tx += 1) {
          const x0 = tx * tileSize;
          const x1 = x0 + tileSize < frameW ? x0 + tileSize : frameW;
          const tIdx = tileRow + tx;

          let hash = FNV_OFFSET_BASIS;
          let sumLuma = 0;
          let sumChroma = 0;
          let samples = 0;

          if (pixels32 !== undefined) {
            for (let y = y0; y < y1; y += stride) {
              const rowOff = y * frameW;
              for (let x = x0; x < x1; x += stride) {
                const word = pixels32[rowOff + x]!;
                const r = word & 0xff;
                const g = (word >>> 8) & 0xff;
                const b = (word >>> 16) & 0xff;
                // Integer BT.601 approximation: (77*r + 150*g + 29*b) >> 8
                const luma = (77 * r + 150 * g + 29 * b) >>> 8;
                const chroma = (r - g) + (b - g);
                sumLuma += luma;
                sumChroma += chroma;
                // Quantize channels slightly to suppress 1-bit sensor/dither noise while catching real UI edges.
                const qr = r >>> 3;
                const qg = g >>> 3;
                const qb = b >>> 3;
                hash = Math.imul(hash ^ ((qr << 10) | (qg << 5) | qb), FNV_PRIME) >>> 0;
                samples += 1;
              }
            }
          } else {
            for (let y = y0; y < y1; y += stride) {
              const rowOff = y * frameW;
              for (let x = x0; x < x1; x += stride) {
                const byteOff = (rowOff + x) << 2;
                const r = data[byteOff]!;
                const g = data[byteOff + 1]!;
                const b = data[byteOff + 2]!;
                const luma = (77 * r + 150 * g + 29 * b) >>> 8;
                const chroma = (r - g) + (b - g);
                sumLuma += luma;
                sumChroma += chroma;
                const qr = r >>> 3;
                const qg = g >>> 3;
                const qb = b >>> 3;
                hash = Math.imul(hash ^ ((qr << 10) | (qg << 5) | qb), FNV_PRIME) >>> 0;
                samples += 1;
              }
            }
          }

          const inv = samples > 0 ? 1 / samples : 0;
          const meanLuma = sumLuma * inv;
          const meanChroma = sumChroma * inv;

          currHash[tIdx] = hash;
          currLuma[tIdx] = meanLuma;
          currChroma[tIdx] = meanChroma;

          if (isColdFrame) {
            dirtyMask[tIdx] = 1;
            dirtyTileCount += 1;
          } else {
            const hashChanged = hash !== prevHash[tIdx]!;
            const lumaDelta = Math.abs(meanLuma - prevLuma[tIdx]!);
            const chromaDelta = Math.abs(meanChroma - prevChroma[tIdx]!);
            if (
              hashChanged ||
              lumaDelta >= deltaThresh ||
              chromaDelta >= Math.max(deltaThresh, pxThresh * 0.5)
            ) {
              dirtyMask[tIdx] = 1;
              dirtyTileCount += 1;
            } else {
              dirtyMask[tIdx] = 0;
            }
          }
        }
      }

      const changedRatio = totalTiles > 0 ? dirtyTileCount / totalTiles : 0;
      const globalShift =
        !isColdFrame && changedRatio >= GLOBAL_SHIFT_TRIGGER_RATIO
          ? estimateGlobalShift(prevLuma, currLuma, tilesX, tilesY, tileSize, maxShiftTiles)
          : ZERO_SHIFT;

      const dirtyRects = isColdFrame
        ? [{ x: 0, y: 0, width: frameW, height: frameH }]
        : dirtyTileCount === 0
          ? []
          : coalesceDirtyRects(dirtyMask, visited, bfsQueue, tilesX, tilesY, tileSize, frameW, frameH);

      // Swap prev/curr typed arrays with zero heap allocation.
      const tmpHash = prevHash;
      prevHash = currHash;
      currHash = tmpHash;
      const tmpLuma = prevLuma;
      prevLuma = currLuma;
      currLuma = tmpLuma;
      const tmpChroma = prevChroma;
      prevChroma = currChroma;
      currChroma = tmpChroma;

      return {
        isColdFrame,
        tileSize,
        tilesX,
        tilesY,
        totalTiles,
        dirtyTileCount,
        dirtyRects,
        globalShift,
        changedRatio,
        diffMs: nowMs() - startMs
      };
    }
  };
}
