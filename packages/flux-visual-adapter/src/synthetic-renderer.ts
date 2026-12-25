import type {
  BoundingBox,
  ClientRgbColor,
  PrivilegedGroundTruthLabel,
  RgbaFrame
} from "./types.ts";

/** Mutable RGBA software drawing canvas used purely for tests and benchmarks (zero DOM). */
export type PixelCanvas = {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
  readonly toFrame: (frameIndex?: number, timestampMs?: number) => RgbaFrame;
  readonly fillRect: (x: number, y: number, w: number, h: number, color: ClientRgbColor) => void;
  readonly fillRoundedRect: (x: number, y: number, w: number, h: number, radius: number, color: ClientRgbColor) => void;
  readonly strokeRect: (x: number, y: number, w: number, h: number, thickness: number, color: ClientRgbColor) => void;
  readonly drawShadow: (x: number, y: number, w: number, h: number, offset: number, darken: number) => void;
  readonly drawTextStripes: (x: number, y: number, w: number, h: number, color: ClientRgbColor) => void;
  readonly drawIconGlyph: (x: number, y: number, size: number, color: ClientRgbColor) => void;
};

/** Output of a synthetic scene renderer pairing a pure pixel frame with optional offline ground-truth labels. */
export type RenderedScene = {
  readonly frame: RgbaFrame;
  readonly labels: readonly PrivilegedGroundTruthLabel[];
};

function clampByte(n: number): number {
  return n < 0 ? 0 : n > 255 ? 255 : n | 0;
}

/** Creates a pure-JS RGBA canvas filled with `bg` (no DOM, no external libraries). */
export function createPixelCanvas(width: number, height: number, bg: ClientRgbColor): PixelCanvas {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = bg.r;
    data[i + 1] = bg.g;
    data[i + 2] = bg.b;
    data[i + 3] = 255;
  }

  const fillRect = (x: number, y: number, w: number, h: number, color: ClientRgbColor): void => {
    const x0 = Math.max(0, Math.floor(x));
    const y0 = Math.max(0, Math.floor(y));
    const x1 = Math.min(width, Math.floor(x + w));
    const y1 = Math.min(height, Math.floor(y + h));
    for (let py = y0; py < y1; py += 1) {
      let off = (py * width + x0) << 2;
      for (let px = x0; px < x1; px += 1) {
        data[off] = color.r;
        data[off + 1] = color.g;
        data[off + 2] = color.b;
        data[off + 3] = 255;
        off += 4;
      }
    }
  };

  const fillRoundedRect = (
    x: number,
    y: number,
    w: number,
    h: number,
    radius: number,
    color: ClientRgbColor
  ): void => {
    const r = Math.min(radius, Math.floor(w / 2), Math.floor(h / 2));
    const x0 = Math.max(0, Math.floor(x));
    const y0 = Math.max(0, Math.floor(y));
    const x1 = Math.min(width, Math.floor(x + w));
    const y1 = Math.min(height, Math.floor(y + h));
    const rSq = r * r;
    for (let py = y0; py < y1; py += 1) {
      const ly = py - y0;
      const ry = y1 - 1 - py;
      for (let px = x0; px < x1; px += 1) {
        const lx = px - x0;
        const rx = x1 - 1 - px;
        let skip = false;
        if (lx < r && ly < r) {
          const dx = r - lx - 1;
          const dy = r - ly - 1;
          if (dx * dx + dy * dy > rSq) skip = true;
        } else if (rx < r && ly < r) {
          const dx = r - rx - 1;
          const dy = r - ly - 1;
          if (dx * dx + dy * dy > rSq) skip = true;
        } else if (lx < r && ry < r) {
          const dx = r - lx - 1;
          const dy = r - ry - 1;
          if (dx * dx + dy * dy > rSq) skip = true;
        } else if (rx < r && ry < r) {
          const dx = r - rx - 1;
          const dy = r - ry - 1;
          if (dx * dx + dy * dy > rSq) skip = true;
        }
        if (skip) continue;
        const off = (py * width + px) << 2;
        data[off] = color.r;
        data[off + 1] = color.g;
        data[off + 2] = color.b;
        data[off + 3] = 255;
      }
    }
  };

  const strokeRect = (
    x: number,
    y: number,
    w: number,
    h: number,
    thickness: number,
    color: ClientRgbColor
  ): void => {
    fillRect(x, y, w, thickness, color);
    fillRect(x, y + h - thickness, w, thickness, color);
    fillRect(x, y, thickness, h, color);
    fillRect(x + w - thickness, y, thickness, h, color);
  };

  const drawShadow = (x: number, y: number, w: number, h: number, offset: number, darken: number): void => {
    const shadeArea = (sx: number, sy: number, sw: number, sh: number): void => {
      const x0 = Math.max(0, Math.floor(sx));
      const y0 = Math.max(0, Math.floor(sy));
      const x1 = Math.min(width, Math.floor(sx + sw));
      const y1 = Math.min(height, Math.floor(sy + sh));
      for (let py = y0; py < y1; py += 1) {
        let off = (py * width + x0) << 2;
        for (let px = x0; px < x1; px += 1) {
          data[off] = clampByte(data[off]! - darken);
          data[off + 1] = clampByte(data[off + 1]! - darken);
          data[off + 2] = clampByte(data[off + 2]! - darken);
          off += 4;
        }
      }
    };
    // Subtle outer halo right/bottom (stays under region colorThreshold so shadow never fuses with surface!).
    shadeArea(x + offset, y + h, w, offset);
    shadeArea(x + w, y + offset, offset, h - offset);
  };

  const drawTextStripes = (x: number, y: number, w: number, h: number, color: ClientRgbColor): void => {
    const barW = 4;
    const gap = 3;
    let cx = Math.floor(x);
    const limit = Math.floor(x + w);
    while (cx + barW <= limit) {
      fillRect(cx, y, barW, h, color);
      cx += barW + gap;
    }
  };

  const drawIconGlyph = (x: number, y: number, size: number, color: ClientRgbColor): void => {
    const s = Math.max(8, Math.floor(size));
    strokeRect(x, y, s, s, 2, color);
    fillRect(x + Math.floor(s * 0.25), y + Math.floor(s * 0.25), Math.floor(s * 0.5), 2, color);
    fillRect(x + Math.floor(s * 0.25), y + Math.floor(s * 0.5), Math.floor(s * 0.35), Math.floor(s * 0.28), color);
  };

  return {
    width,
    height,
    data,
    toFrame: (frameIndex = 0, timestampMs = 0): RgbaFrame => ({
      width,
      height,
      data,
      frameIndex,
      timestampMs
    }),
    fillRect,
    fillRoundedRect,
    strokeRect,
    drawShadow,
    drawTextStripes,
    drawIconGlyph
  };
}

/** Layout options for synthetic storefront cards rendered purely as RGBA pixels. */
export type StorefrontSceneOptions = {
  readonly width?: number;
  readonly height?: number;
  readonly cardCount?: number;
  readonly startX?: number;
  readonly startY?: number;
  readonly cardWidth?: number;
  readonly cardHeight?: number;
  readonly cardGap?: number;
  readonly ctaColor?: ClientRgbColor;
  readonly disabledCardIndex?: number;
  readonly frameIndex?: number;
  readonly timestampMs?: number;
  readonly withModalOverlay?: boolean;
};

const BG_LIGHT: ClientRgbColor = { r: 236, g: 240, b: 246 };
const CARD_WHITE: ClientRgbColor = { r: 255, g: 255, b: 255 };
const IMAGE_TILE: ClientRgbColor = { r: 196, g: 210, b: 228 };
const DARK_INK: ClientRgbColor = { r: 30, g: 41, b: 59 };
const MUTED_BTN: ClientRgbColor = { r: 218, g: 222, b: 228 };
const MUTED_INK: ClientRgbColor = { r: 148, g: 155, b: 165 };
const DEFAULT_CTA: ClientRgbColor = { r: 32, g: 98, b: 235 };
const ACCENT_BADGE: ClientRgbColor = { r: 234, g: 88, b: 12 };
const ERROR_BADGE: ClientRgbColor = { r: 220, g: 38, b: 38 };
const FOCUS_RING: ClientRgbColor = { r: 37, g: 99, b: 235 };

function drawStorefrontCard(
  canvas: PixelCanvas,
  x: number,
  y: number,
  w: number,
  h: number,
  index: number,
  ctaColor: ClientRgbColor,
  isDisabled: boolean
): PrivilegedGroundTruthLabel[] {
  const labels: PrivilegedGroundTruthLabel[] = [];
  canvas.fillRect(x, y, w, h, CARD_WHITE);

  const cardBounds: BoundingBox = { x, y, width: w, height: h };
  labels.push({
    labelId: `card_${String(index)}`,
    bounds: cardBounds,
    visualRole: "item_card",
    privilegedAttributes: { host_kind: "record_card", price_cents: 1850 + index * 300 }
  });

  // Top media icon tile.
  const imgW = w - 32;
  const imgH = 72;
  canvas.fillRect(x + 16, y + 16, imgW, imgH, IMAGE_TILE);
  canvas.drawIconGlyph(x + Math.floor(w / 2) - 18, y + 34, 36, DARK_INK);

  // Price-like dark stripe bar.
  canvas.fillRect(x + 16, y + 106, 84, 18, CARD_WHITE);
  canvas.drawTextStripes(x + 16, y + 108, 80, 12, DARK_INK);

  // Primary CTA pill vs muted disabled button.
  const btnX = x + 16;
  const btnY = y + h - 54;
  const btnW = w - 32;
  const btnH = 38;
  const btnBounds: BoundingBox = { x: btnX, y: btnY, width: btnW, height: btnH };

  if (isDisabled) {
    canvas.fillRoundedRect(btnX, btnY, btnW, btnH, 10, MUTED_BTN);
    canvas.drawTextStripes(btnX + 20, btnY + 13, btnW - 40, 12, MUTED_INK);
    labels.push({
      labelId: `cta_${String(index)}`,
      bounds: btnBounds,
      visualRole: "disabled_control",
      affordance: "none",
      privilegedAttributes: { host_kind: "action_control", host_disabled: true, sku: `SKU-D${String(index)}` }
    });
  } else {
    canvas.fillRoundedRect(btnX, btnY, btnW, btnH, 10, ctaColor);
    canvas.drawTextStripes(btnX + 20, btnY + 13, btnW - 40, 12, CARD_WHITE);
    labels.push({
      labelId: `cta_${String(index)}`,
      bounds: btnBounds,
      visualRole: "cta_control",
      affordance: "primary_activate",
      isTarget: true,
      privilegedAttributes: { host_kind: "action_control", host_disabled: false, sku: `SKU-A${String(index)}` }
    });
  }
  return labels;
}

/** Renders a pure-pixel storefront card grid with CTA buttons, disabled controls, and optional modal occlusion. */
export function renderStorefrontScene(options: StorefrontSceneOptions = {}): RenderedScene {
  const width = options.width ?? 1280;
  const height = options.height ?? 720;
  const cardCount = options.cardCount ?? 3;
  const startX = options.startX ?? 80;
  const startY = options.startY ?? 120;
  const cardWidth = options.cardWidth ?? 220;
  const cardHeight = options.cardHeight ?? 230;
  const cardGap = options.cardGap ?? 44;
  const ctaColor = options.ctaColor ?? DEFAULT_CTA;
  const disabledIdx = options.disabledCardIndex ?? -1;

  const canvas = createPixelCanvas(width, height, BG_LIGHT);
  const labels: PrivilegedGroundTruthLabel[] = [];

  for (let i = 0; i < cardCount; i += 1) {
    const cx = startX + i * (cardWidth + cardGap);
    labels.push(
      ...drawStorefrontCard(canvas, cx, startY, cardWidth, cardHeight, i, ctaColor, i === disabledIdx)
    );
  }

  if (options.withModalOverlay === true) {
    // Realistic translucent slate backdrop scrim: rgba(15, 23, 42, 0.60).
    for (let i = 0; i < canvas.data.length; i += 4) {
      canvas.data[i] = clampByte(Math.round(canvas.data[i]! * 0.4 + 15 * 0.6));
      canvas.data[i + 1] = clampByte(Math.round(canvas.data[i + 1]! * 0.4 + 23 * 0.6));
      canvas.data[i + 2] = clampByte(Math.round(canvas.data[i + 2]! * 0.4 + 42 * 0.6));
    }
    const mx = Math.floor(width * 0.25);
    const my = Math.floor(height * 0.16);
    const mw = 420;
    const mh = 260;
    // Drop shadow onto dimmed backdrop; region-extractor detects and trims shadow fringe cleanly.
    canvas.drawShadow(mx, my, mw, mh, 6, 20);
    canvas.fillRect(mx, my, mw, mh, CARD_WHITE);
    canvas.fillRect(mx + 24, my + 24, 180, 18, CARD_WHITE);
    canvas.drawTextStripes(mx + 24, my + 26, 170, 14, DARK_INK);
    // Input box inside modal.
    canvas.strokeRect(mx + 24, my + 82, mw - 48, 38, 2, FOCUS_RING);
    // Confirm CTA inside modal.
    canvas.fillRoundedRect(mx + mw - 180, my + mh - 62, 156, 40, 10, ctaColor);
    canvas.drawTextStripes(mx + mw - 156, my + mh - 48, 108, 12, CARD_WHITE);
    // Muted cancel button inside modal.
    canvas.fillRoundedRect(mx + 24, my + mh - 62, 120, 40, 10, MUTED_BTN);
    canvas.drawTextStripes(mx + 42, my + mh - 48, 84, 12, DARK_INK);

    labels.push({
      labelId: "modal_dialog",
      bounds: { x: mx, y: my, width: mw, height: mh },
      visualRole: "overlay_dialog",
      affordance: "dismiss_overlay"
    });
  }

  return {
    frame: canvas.toFrame(options.frameIndex ?? 0, options.timestampMs ?? 0),
    labels
  };
}

/** Renders a pure-pixel form panel with outlined input boxes, focus ring, error badge, and submit CTA. */
export function renderFormScene(width = 1280, height = 720, frameIndex = 0): RenderedScene {
  const canvas = createPixelCanvas(width, height, BG_LIGHT);
  const px = 220;
  const py = 100;
  const pw = 460;
  const ph = 320;
  canvas.fillRect(px, py, pw, ph, CARD_WHITE);

  // Focused input box.
  canvas.strokeRect(px + 32, py + 44, pw - 64, 42, 2, FOCUS_RING);
  // Plain outlined input box.
  canvas.strokeRect(px + 32, py + 116, pw - 64, 42, 2, MUTED_INK);
  // Compact error badge.
  canvas.fillRoundedRect(px + 32, py + 174, 48, 22, 6, ERROR_BADGE);
  // Accent highlight badge.
  canvas.fillRoundedRect(px + 96, py + 174, 48, 22, 6, ACCENT_BADGE);
  // Submit CTA pill.
  canvas.fillRoundedRect(px + pw - 192, py + ph - 66, 160, 42, 10, DEFAULT_CTA);
  canvas.drawTextStripes(px + pw - 168, py + ph - 51, 112, 12, CARD_WHITE);

  return {
    frame: canvas.toFrame(frameIndex, frameIndex * 16),
    labels: [
      { labelId: "form_panel", bounds: { x: px, y: py, width: pw, height: ph }, visualRole: "form_panel" },
      { labelId: "input_focus", bounds: { x: px + 32, y: py + 44, width: pw - 64, height: 42 }, visualRole: "text_input", affordance: "focus_input" },
      { labelId: "error_badge", bounds: { x: px + 32, y: py + 174, width: 48, height: 22 }, visualRole: "status_badge" },
      { labelId: "submit_cta", bounds: { x: px + pw - 192, y: py + ph - 66, width: 160, height: 42 }, visualRole: "cta_control", affordance: "primary_activate", isTarget: true }
    ]
  };
}

/** Options for the 2.5D moving-target scene with fixed HUD bar and camera pan. */
export type World25dSceneOptions = {
  readonly width?: number;
  readonly height?: number;
  readonly cameraPanX?: number;
  readonly cameraPanY?: number;
  readonly targetWorldX?: number;
  readonly targetWorldY?: number;
  readonly frameIndex?: number;
  readonly timestampMs?: number;
};

/**
 * Renders a pure-pixel 2.5D scene combining:
 * - Fixed top HUD bar (`observer_relative`)
 * - Textured ground landmarks + stationary world obstacle (`world_stationary`, shifts with camera pan)
 * - Independently moving high-contrast target (`independently_moving`)
 */
export function renderWorld25dScene(options: World25dSceneOptions = {}): RenderedScene {
  const width = options.width ?? 960;
  const height = options.height ?? 540;
  const panX = options.cameraPanX ?? 0;
  const panY = options.cameraPanY ?? 0;
  const targetWorldX = options.targetWorldX ?? 500;
  const targetWorldY = options.targetWorldY ?? 280;

  const canvas = createPixelCanvas(width, height, { r: 214, g: 226, b: 210 });

  // World-stationary floor grid pillars so global pan shift is unmistakably observable in coarse luma.
  for (let gx = -128; gx < width + 192; gx += 128) {
    for (let gy = 96; gy < height + 128; gy += 128) {
      canvas.fillRect(gx + panX, gy + panY, 44, 44, { r: 170, g: 188, b: 164 });
    }
  }

  // Stationary world obstacle (moves strictly with camera pan).
  const obsX = 220 + panX;
  const obsY = 210 + panY;
  canvas.fillRect(obsX, obsY, 96, 96, { r: 92, g: 100, b: 112 });

  // Independently moving high-contrast target.
  const tx = targetWorldX + panX;
  const ty = targetWorldY + panY;
  canvas.fillRoundedRect(tx, ty, 58, 58, 12, { r: 225, g: 72, b: 48 });
  canvas.drawIconGlyph(tx + 11, ty + 11, 36, CARD_WHITE);

  // Observer-relative HUD bar pinned to top of frame regardless of camera pan.
  canvas.fillRect(24, 16, width - 48, 42, { r: 30, g: 41, b: 59 });
  canvas.fillRoundedRect(42, 26, 120, 22, 6, { r: 56, g: 189, b: 248 });

  return {
    frame: canvas.toFrame(options.frameIndex ?? 0, options.timestampMs ?? 0),
    labels: [
      { labelId: "hud_bar", bounds: { x: 24, y: 16, width: width - 48, height: 42 }, visualRole: "hud_bar" },
      { labelId: "world_obstacle", bounds: { x: obsX, y: obsY, width: 96, height: 96 }, visualRole: "obstacle" },
      { labelId: "moving_target", bounds: { x: tx, y: ty, width: 58, height: 58 }, visualRole: "dynamic_target", affordance: "approach_target", isTarget: true }
    ]
  };
}
