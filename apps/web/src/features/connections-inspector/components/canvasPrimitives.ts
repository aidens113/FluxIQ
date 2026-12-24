import type { NodeShapeKind, ProjectedEdge3D } from "../model";

export type CanvasThemePalette = {
  readonly canvas: string;
  readonly surfaceRaised: string;
  readonly text: string;
  readonly textSoft: string;
  readonly textDim: string;
  readonly muted: string;
  readonly edge: string;
  readonly line: string;
  readonly accent: string;
  readonly success: string;
  readonly warning: string;
  readonly danger: string;
  readonly fontSans: string;
  readonly fontMono: string;
};

export type LabelBox = {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
};

function readCssToken(style: CSSStyleDeclaration | null, token: string, fallback: string): string {
  const value = style?.getPropertyValue(token).trim();
  return value !== undefined && value.length > 0 ? value : fallback;
}

export function resolveCanvasThemePalette(element: HTMLElement | null): CanvasThemePalette {
  const style =
    element !== null && typeof window !== "undefined" ? window.getComputedStyle(element) : null;
  return {
    canvas: readCssToken(style, "--canvas", "#0f141d"),
    surfaceRaised: readCssToken(style, "--surface-raised", "#1a2230"),
    text: readCssToken(style, "--text", "#edf2f7"),
    textSoft: readCssToken(style, "--text-soft", "#c5d1e0"),
    textDim: readCssToken(style, "--text-dim", "#8a99ad"),
    muted: readCssToken(style, "--muted", "#94a3b8"),
    edge: readCssToken(style, "--edge", "#364458"),
    line: readCssToken(style, "--line", "#243041"),
    accent: readCssToken(style, "--accent", "#58a6ff"),
    success: readCssToken(style, "--success", "#3fb950"),
    warning: readCssToken(style, "--warning", "#d29922"),
    danger: readCssToken(style, "--danger", "#f85149"),
    fontSans: readCssToken(style, "--font-sans", "system-ui, sans-serif"),
    fontMono: readCssToken(style, "--font-mono", "ui-monospace, monospace")
  };
}

export function resolveColorToken(token: string, palette: CanvasThemePalette): string {
  if (token.includes("--accent") && token.includes("--success")) return palette.success;
  if (token.includes("--danger") && token.includes("--accent")) return palette.danger;
  if (token.includes("--accent")) return palette.accent;
  if (token.includes("--success")) return palette.success;
  if (token.includes("--warning")) return palette.warning;
  if (token.includes("--danger")) return palette.danger;
  if (token.includes("--text-soft")) return palette.textSoft;
  if (token.includes("--muted")) return palette.muted;
  return palette.accent;
}

function traceRegularPolygon(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  sides: number,
  rotationRad: number
): void {
  ctx.beginPath();
  for (let idx = 0; idx < sides; idx += 1) {
    const angle = rotationRad + (idx / sides) * Math.PI * 2;
    const x = cx + Math.cos(angle) * radius;
    const y = cy + Math.sin(angle) * radius;
    if (idx === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

export function traceNodeShape(
  ctx: CanvasRenderingContext2D,
  shape: NodeShapeKind,
  cx: number,
  cy: number,
  r: number
): void {
  if (shape === "circle") {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    return;
  }
  if (shape === "hexagon") {
    traceRegularPolygon(ctx, cx, cy, r * 1.12, 6, -Math.PI / 6);
    return;
  }
  if (shape === "diamond") {
    traceRegularPolygon(ctx, cx, cy, r * 1.22, 4, 0);
    return;
  }
  if (shape === "triangle") {
    traceRegularPolygon(ctx, cx, cy, r * 1.28, 3, -Math.PI / 2);
    return;
  }
  if (shape === "octagon") {
    traceRegularPolygon(ctx, cx, cy, r * 1.14, 8, Math.PI / 8);
    return;
  }
  const half = r * 0.96;
  const corner = Math.max(2, r * 0.35);
  ctx.beginPath();
  ctx.moveTo(cx - half + corner, cy - half);
  ctx.lineTo(cx + half - corner, cy - half);
  ctx.quadraticCurveTo(cx + half, cy - half, cx + half, cy - half + corner);
  ctx.lineTo(cx + half, cy + half - corner);
  ctx.quadraticCurveTo(cx + half, cy + half, cx + half - corner, cy + half);
  ctx.lineTo(cx - half + corner, cy + half);
  ctx.quadraticCurveTo(cx - half, cy + half, cx - half, cy + half - corner);
  ctx.lineTo(cx - half, cy - half + corner);
  ctx.quadraticCurveTo(cx - half, cy - half, cx - half + corner, cy - half);
  ctx.closePath();
}

export function drawArrowHead(
  ctx: CanvasRenderingContext2D,
  edge: ProjectedEdge3D,
  arrowSize: number
): void {
  const dx = edge.x2 - edge.x1;
  const dy = edge.y2 - edge.y1;
  const length = Math.hypot(dx, dy);
  if (length < edge.targetScreenRadius + arrowSize + 4) return;
  const ux = dx / length;
  const uy = dy / length;
  const tipX = edge.x2 - ux * (edge.targetScreenRadius + 3);
  const tipY = edge.y2 - uy * (edge.targetScreenRadius + 3);
  const baseX = tipX - ux * arrowSize;
  const baseY = tipY - uy * arrowSize;
  const perpX = -uy * (arrowSize * 0.48);
  const perpY = ux * (arrowSize * 0.48);

  ctx.beginPath();
  ctx.moveTo(tipX, tipY);
  ctx.lineTo(baseX + perpX, baseY + perpY);
  ctx.lineTo(baseX - perpX, baseY - perpY);
  ctx.closePath();
  ctx.fill();
}

export function drawPillText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  palette: CanvasThemePalette,
  borderColor: string,
  emphasized: boolean
): LabelBox {
  ctx.font = `${emphasized ? "600" : "500"} ${emphasized ? 11.5 : 10.5}px ${palette.fontSans}`;
  const metrics = ctx.measureText(text);
  const padX = 6;
  const height = emphasized ? 20 : 18;
  const width = Math.ceil(metrics.width) + padX * 2;
  const rx = x;
  const ry = y - height / 2;

  ctx.save();
  ctx.fillStyle = palette.surfaceRaised;
  ctx.strokeStyle = borderColor;
  ctx.lineWidth = emphasized ? 1.5 : 1;
  ctx.globalAlpha = emphasized ? 0.96 : 0.88;
  ctx.beginPath();
  ctx.roundRect(rx, ry, width, height, 6);
  ctx.fill();
  ctx.stroke();

  ctx.globalAlpha = 1;
  ctx.fillStyle = emphasized ? palette.text : palette.textSoft;
  ctx.textBaseline = "middle";
  ctx.fillText(text, rx + padX, y + 0.5);
  ctx.restore();

  return { x: rx, y: ry, w: width, h: height };
}

export function boxesOverlap(a: LabelBox, b: LabelBox): boolean {
  return a.x < b.x + b.w + 3 && a.x + a.w + 3 > b.x && a.y < b.y + b.h + 2 && a.y + a.h + 2 > b.y;
}
