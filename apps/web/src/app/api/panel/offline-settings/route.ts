import { NextResponse } from "next/server";
import { appRouteIamContract } from "../../../../lib/app-route-iam";
import { withWorkspaceRouteJson } from "../../../../lib/workspaces";
import { readOfflineSettingsChange } from "./offline-settings-change";

const ROUTE = "/api/panel/offline-settings";

/**
 * The panel's two offline settings (t1114 I-7): saving every exploring or repairing
 * attempt's recording with its Flow, and running Flows offline against them. GET reads the
 * workspace's pair, and with `?projectId=` that project's pair and what an attempt there
 * resolves every layer to. Configuration is the panel's (user, 2026-11-27), so only a
 * signed-in panel caller reaches it, decided by IAM on the workspace or that project.
 */
export async function GET(request: Request): Promise<Response> {
  const projectId = new URL(request.url).searchParams.get("projectId") || null;
  return await withWorkspaceRouteJson(request, appRouteIamContract("GET", ROUTE), projectId === null ? {} : { projectId }, async ({ fluxiq }) => {
    const settings = fluxiq.programs.offlineSettings;
    return {
      workspace: await settings.workspace(),
      ...(projectId === null ? {} : { project: await settings.project(projectId), resolved: await settings.resolvedFor(projectId) })
    };
  });
}

/**
 * Sets the workspace's pair (`{scope: "workspace", ...}`) or one project's
 * (`{scope: "project", projectId, ...}`): each setting `true`, `false`, or `null` to
 * leave it to the layers below; a setting left out is unchanged.
 */
export async function POST(request: Request): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return NextResponse.json({ ok: false, error: "Send the settings as a JSON object." }, { status: 400 });
  }
  const change = readOfflineSettingsChange(body);
  if (!change.ok) return NextResponse.json({ ok: false, error: change.error }, { status: 400 });
  const { scope, values } = change.value;
  if (scope.kind === "workspace") {
    return await withWorkspaceRouteJson(request, appRouteIamContract("POST", ROUTE, "workspace"), {}, async ({ fluxiq }) => ({ workspace: await fluxiq.programs.offlineSettings.setWorkspace(values) }));
  }
  return await withWorkspaceRouteJson(request, appRouteIamContract("POST", ROUTE, "project"), { projectId: scope.projectId }, async ({ fluxiq }) => {
    const settings = fluxiq.programs.offlineSettings;
    return { project: await settings.setProject(scope.projectId, values), resolved: await settings.resolvedFor(scope.projectId) };
  });
}
