import { NextResponse } from "next/server";
import { createDefaultConnectionsInspectorService, openConnectionsModelDbSource } from "fluxiq/connections/inspector";

export const dynamic = "force-dynamic";

/** Neighbors an item detail response includes when read from the mounted `.fxkm` model database. */
const ITEM_NEIGHBOR_MAX_NODES = 120;
const TYPED_FXKM_RECORD_ID_PATTERN = /^(?:l1|l2|l2_5|l3):[flr]:\d+$/u;

export async function GET(
  _request: Request,
  context: { params: Promise<{ itemId: string }> }
) {
  const { itemId } = await context.params;
  let decodedId: string;
  try {
    decodedId = decodeURIComponent(itemId);
  } catch {
    return NextResponse.json({ error: "Invalid item identifier" }, { status: 400 });
  }

  // Typed FXKM record IDs live exclusively in the mounted `.fxkm` store; skip rebuilding the bundled model.
  if (!TYPED_FXKM_RECORD_ID_PATTERN.test(decodedId)) {
    const fromMemory = createDefaultConnectionsInspectorService().getItemDetail(decodedId);
    if (fromMemory !== undefined) {
      return NextResponse.json(fromMemory);
    }
  }

  const modelDb = await openConnectionsModelDbSource();
  const fromDb =
    modelDb !== undefined ? await modelDb.getItemDetail(decodedId, ITEM_NEIGHBOR_MAX_NODES) : undefined;
  if (fromDb === undefined) {
    return NextResponse.json({ error: "Symbolic knowledge item not found" }, { status: 404 });
  }

  return NextResponse.json(fromDb);
}
