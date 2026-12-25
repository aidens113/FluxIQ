import { NextResponse } from "next/server";
import { openConnectionsModelDbSource } from "fluxiq/connections/inspector";

export const dynamic = "force-dynamic";

/** Nodes one neighborhood request may return; the viewer merges each answer into its graph. */
const DEFAULT_NEIGHBORHOOD_MAX_NODES = 160;
const MIN_NEIGHBORHOOD_MAX_NODES = 1;
const MAX_NEIGHBORHOOD_MAX_NODES = 500;

function parseMaxNodes(searchParams: URLSearchParams): number {
  const raw = searchParams.get("maxNodes");
  if (raw === null || raw.trim().length === 0) return DEFAULT_NEIGHBORHOOD_MAX_NODES;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return DEFAULT_NEIGHBORHOOD_MAX_NODES;
  return Math.max(MIN_NEIGHBORHOOD_MAX_NODES, Math.min(MAX_NEIGHBORHOOD_MAX_NODES, parsed));
}

/** One- or two-hop neighborhood around a concept in the mounted `.fxkm` model database. */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const focusId = searchParams.get("focusId")?.trim() ?? "";
  if (focusId.length === 0) return NextResponse.json({ ok: false, code: "focus_id_required" }, { status: 400 });
  const depth: 1 | 2 = searchParams.get("depth") === "2" ? 2 : 1;
  const maxNodes = parseMaxNodes(searchParams);
  const source = await openConnectionsModelDbSource();
  if (source === undefined) return NextResponse.json({ ok: false, code: "model_db_missing" }, { status: 404 });
  const snapshot = await source.getNeighborhood(focusId, depth, maxNodes);
  return NextResponse.json(snapshot);
}
