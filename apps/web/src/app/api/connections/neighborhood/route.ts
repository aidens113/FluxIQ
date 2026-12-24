import { NextResponse } from "next/server";
import { openConnectionsModelDbSource } from "fluxiq/connections/inspector";

export const dynamic = "force-dynamic";

/** Nodes one neighborhood request may return; the viewer merges each answer into its graph. */
const NEIGHBORHOOD_MAX_NODES = 160;

/** One- or two-hop neighborhood around a fact, concept, lexicon entry or rule, from the model database. */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const focus = searchParams.get("focus")?.trim() ?? "";
  if (focus.length === 0) return NextResponse.json({ ok: false, code: "focus_required" }, { status: 400 });
  const depth: 1 | 2 = searchParams.get("depth") === "2" ? 2 : 1;
  const source = await openConnectionsModelDbSource();
  if (source === undefined) return NextResponse.json({ ok: false, code: "model_db_missing" }, { status: 404 });
  const snapshot = await source.getNeighborhood(focus, depth, NEIGHBORHOOD_MAX_NODES);
  return NextResponse.json(snapshot);
}
