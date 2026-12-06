import { NextResponse } from "next/server";
import { appRouteIamContract, type AppRouteIamContract } from "../../../../lib/app-route-iam";
import { withWorkspaceRouteJson, workspaceRouteContext } from "../../../../lib/workspaces";
import { authorizeWorkspaceRoute } from "../../../../lib/workspaces/routes";
import { buildPanelSettingsResponse } from "./build-response";
import { readPanelSettingsChange } from "./read-change";

const ROUTE = "/api/panel/settings";

/**
 * Reads the panel's unified settings (settings plan, E7): effective values across Core's defaults,
 * the self-host settings file, the workspace layer and (with `?projectId=`) a project layer, with
 * `setBy`, `from` (file source), and each key's `kind` (`behaviour` | `access` | `server`).
 *
 * Separate IAM actions guard behaviour (`studio:GetSettings`) and access (`iam:GetAccessSettings`)
 * reads: `?kind=access` requires `iam:GetAccessSettings` (403 otherwise); an unfiltered GET requires
 * `studio:GetSettings` and includes access & server settings only when `iam:GetAccessSettings` is
 * also allowed. Configuration belongs to the panel, so only a signed-in panel caller reaches it.
 */
export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const projectId = url.searchParams.get("projectId")?.trim() || undefined;
  const kind = url.searchParams.get("kind")?.trim() || undefined;
  if (kind !== undefined && kind !== "behaviour" && kind !== "access") {
    return NextResponse.json({ ok: false, error: 'kind must be "behaviour" or "access".' }, { status: 400 });
  }
  const resources = projectId === undefined ? {} : { projectId };
  if (kind === "access") {
    return await withWorkspaceRouteJson(request, appRouteIamContract("GET", ROUTE, "access"), resources, async ({ fluxiq }) =>
      await buildPanelSettingsResponse({ settings: fluxiq.programs.settings, projectId, includeBehaviour: false, includeAccess: true })
    );
  }
  if (kind === "behaviour") {
    return await withWorkspaceRouteJson(request, appRouteIamContract("GET", ROUTE, "behaviour"), resources, async ({ fluxiq }) =>
      await buildPanelSettingsResponse({ settings: fluxiq.programs.settings, projectId, includeBehaviour: true, includeAccess: false })
    );
  }
  return await withWorkspaceRouteJson(request, appRouteIamContract("GET", ROUTE, "behaviour"), resources, async ({ fluxiq }, caller) => {
    const accessRefusal = await authorizeWorkspaceRoute(fluxiq, appRouteIamContract("GET", ROUTE, "access"), caller, resources);
    return await buildPanelSettingsResponse({
      settings: fluxiq.programs.settings,
      projectId,
      includeBehaviour: true,
      includeAccess: accessRefusal === null
    });
  });
}

/**
 * Sets or clears workspace (`{ scope: "workspace", values }`) or project
 * (`{ scope: "project", projectId, values }`) settings: a key set to `null` clears the override at
 * that layer; absent keys are untouched. Behaviour keys and access keys are checked against their
 * own IAM actions before anything is written.
 */
export async function PUT(request: Request): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return NextResponse.json({ ok: false, error: "Send the settings as a JSON object." }, { status: 400 });
  }
  const parsed = readPanelSettingsChange(body);
  if (!parsed.ok) return NextResponse.json({ ok: false, error: parsed.error, problems: parsed.problems }, { status: 400 });
  const { scope, values, hasBehaviour, hasAccess } = parsed.value;
  const resources = scope.kind === "project" ? { projectId: scope.projectId } : {};
  const contracts: AppRouteIamContract[] = [
    ...(hasBehaviour ? [appRouteIamContract("PUT", ROUTE, scope.kind === "workspace" ? "behaviour-workspace" : "behaviour-project")] : []),
    ...(hasAccess ? [appRouteIamContract("PUT", ROUTE, scope.kind === "workspace" ? "access-workspace" : "access-project")] : [])
  ];
  const selected = await workspaceRouteContext(request, contracts[0]!, resources);
  if (!selected.ok) return NextResponse.json({ ok: false, error: selected.error }, { status: selected.status });
  const context = selected.context;
  try {
    const before = await context.revalidate();
    if (!before.ok) return NextResponse.json({ ok: false, error: before.error }, { status: before.status });
    if (contracts[1] !== undefined) {
      const second = await authorizeWorkspaceRoute(context.fluxiq, contracts[1], before.caller, resources);
      if (second !== null) return NextResponse.json({ ok: false, error: second.error }, { status: second.status });
    }
    if (scope.kind === "workspace") await context.fluxiq.programs.settings.setWorkspace(values);
    else await context.fluxiq.programs.settings.setProject(scope.projectId, values);
    const accessReadRefusal = await authorizeWorkspaceRoute(context.fluxiq, appRouteIamContract("GET", ROUTE, "access"), before.caller, resources);
    const payload = await buildPanelSettingsResponse({
      settings: context.fluxiq.programs.settings,
      projectId: scope.kind === "project" ? scope.projectId : undefined,
      includeBehaviour: true,
      includeAccess: accessReadRefusal === null
    });
    const after = await context.revalidate();
    if (!after.ok) return NextResponse.json({ ok: false, error: after.error }, { status: after.status });
    if (contracts[1] !== undefined) {
      const secondAfter = await authorizeWorkspaceRoute(context.fluxiq, contracts[1], after.caller, resources);
      if (secondAfter !== null) return NextResponse.json({ ok: false, error: secondAfter.error }, { status: secondAfter.status });
    }
    if (!context.current()) return NextResponse.json({ ok: false, error: "Authentication required" }, { status: 401 });
    return NextResponse.json(payload);
  } catch {
    return NextResponse.json({ ok: false, error: "Request could not be completed." }, { status: 500 });
  } finally {
    context.release();
  }
}
