import path from "node:path";
import { NextResponse } from "next/server";
import { resolveFluxIQWebHostRoot } from "../../../lib/fluxiq";
import { createLogger } from "../../../server/log";
import { createMonitoringAlertLog, evaluateMonitoring, resolveMonitoringThresholds } from "../../../server/readiness";
import { resolveFluxIQDeploymentSettings } from "fluxiq/platform/profile";
import { authorizeMonitoringRequest, createMonitoringProbes } from "./server";

export const dynamic = "force-dynamic";

const alertLog = createMonitoringAlertLog(createLogger({ format: resolveFluxIQDeploymentSettings(process.env).logFormat }));

// Operations monitoring for an external monitor: 404 unless FLUXIQ_MONITORING_TOKEN_FILE is set,
// then a bearer token. Answers fixed words and counts only, never a path, id, key or message.
// Reads the host root without creating a runtime, as /api/ready does.
export async function GET(request: Request) {
  const authorization = await authorizeMonitoringRequest({ tokenFile: process.env.FLUXIQ_MONITORING_TOKEN_FILE, authorization: request.headers.get("authorization") });
  if (authorization === "not-enabled") return new NextResponse(null, { status: 404 });
  if (authorization === "unavailable") return NextResponse.json({ status: "failing", alerts: [], reason: "token_unavailable" }, { status: 503 });
  if (authorization === "denied") return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: { "www-authenticate": "Bearer" } });
  const fluxiqDir = path.resolve(resolveFluxIQWebHostRoot(process.cwd()), process.env.FLUXIQ_DIR?.trim() || ".fluxiq");
  const report = await evaluateMonitoring({ probes: createMonitoringProbes({ fluxiqDir }), thresholds: resolveMonitoringThresholds(process.env), nowMs: Date.now() });
  alertLog.observe(report.alerts);
  return NextResponse.json(report, { headers: { "cache-control": "no-store" } });
}
