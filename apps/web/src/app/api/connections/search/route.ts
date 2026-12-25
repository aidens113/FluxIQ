import { NextResponse } from "next/server";
import { openConnectionsModelDbSource } from "fluxiq/connections/inspector";

export const dynamic = "force-dynamic";

/** Search hits one request returns. */
const DEFAULT_SEARCH_LIMIT = 30;
const MIN_SEARCH_LIMIT = 1;
const MAX_SEARCH_LIMIT = 100;

function parseLimit(searchParams: URLSearchParams): number {
  const raw = searchParams.get("limit");
  if (raw === null || raw.trim().length === 0) return DEFAULT_SEARCH_LIMIT;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return DEFAULT_SEARCH_LIMIT;
  return Math.max(MIN_SEARCH_LIMIT, Math.min(MAX_SEARCH_LIMIT, parsed));
}

/** Indexed search across concepts, facts, lexicon entries and rules in the mounted `.fxkm` model database. */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const text = searchParams.get("q")?.trim() ?? "";
  if (text.length === 0) {
    return NextResponse.json({
      items: [],
      totalCount: 0,
      totalCountEstimate: 0,
      isTruncated: false
    });
  }
  const source = await openConnectionsModelDbSource();
  if (source === undefined) return NextResponse.json({ ok: false, code: "model_db_missing" }, { status: 404 });
  return NextResponse.json(await source.search(text, parseLimit(searchParams)));
}
