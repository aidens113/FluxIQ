import { NextResponse } from "next/server";
import { openConnectionsModelDbSource } from "fluxiq/connections/inspector";

export const dynamic = "force-dynamic";

/** Search hits one request returns. */
const SEARCH_LIMIT = 30;

/** Indexed search across concepts, facts, lexicon entries and rules in the model database. */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const text = searchParams.get("q")?.trim() ?? "";
  if (text.length === 0) return NextResponse.json({ items: [], totalCount: 0 });
  const source = await openConnectionsModelDbSource();
  if (source === undefined) return NextResponse.json({ ok: false, code: "model_db_missing" }, { status: 404 });
  return NextResponse.json(await source.search(text, SEARCH_LIMIT));
}
