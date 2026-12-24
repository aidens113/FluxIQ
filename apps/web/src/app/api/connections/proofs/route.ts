import { NextResponse } from "next/server";
import { createDefaultConnectionsInspectorService } from "fluxiq/connections/inspector";

export const dynamic = "force-dynamic";

export function GET() {
  const service = createDefaultConnectionsInspectorService();
  return NextResponse.json({
    proofTrees: service.listProofTrees()
  });
}
