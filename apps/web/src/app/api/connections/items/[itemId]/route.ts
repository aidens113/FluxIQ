import { NextResponse } from "next/server";
import { createDefaultConnectionsInspectorService } from "fluxiq/connections/inspector";

export const dynamic = "force-dynamic";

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

  const service = createDefaultConnectionsInspectorService();
  const response = service.getItemDetail(decodedId);
  if (response === undefined) {
    return NextResponse.json({ error: "Symbolic knowledge item not found" }, { status: 404 });
  }

  return NextResponse.json(response);
}
