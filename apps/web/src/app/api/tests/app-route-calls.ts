// Test support for the app route IAM tests (t803-H2): one call of every route
// and method in the app route IAM table, by a given caller, against the
// fixture's FluxIQ. Import it after mocking `next/headers` and `lib/fluxiq`
// with `app-route-fixture`, so the routes load against the fixture.

import { POST as inviteMember } from "../accounts/invite/route";
import { POST as changeMember } from "../accounts/member/route";
import { GET as listMembers } from "../accounts/members/route";
import { createHmac } from "node:crypto";
import { connectRequestParams } from "../../../features/connect/model";
import { POST as connectAuthorize } from "../connect/authorize";
import { GET as listKeys, POST as enrollKey, DELETE as revokeKey } from "../keys/route";
import { POST as approvePairing } from "../client-gateway/approve-pairing/route";
import { POST as setStudioContext } from "../client-gateway/automation-studio-context/route";
import { POST as dismissPairing } from "../client-gateway/dismiss-pairing/route";
import { POST as firstProject } from "../client-gateway/first-project/route";
import { GET as gatewaySnapshot } from "../client-gateway/snapshot/route";
import { GET as panelChanges } from "../panel/changes/route";
import { GET as getSettings, PUT as setSettings } from "../panel/settings/route";
import { GET as fluxNodeGet, POST as fluxNodePost } from "../fluxnode/v1/[...path]/route";
import { PUT as putTraceArtifact } from "../client-gateway/trace-artifacts/[sha256]/route";
import { GET as inspectIo } from "../framework/io/route";
import { POST as validateIo } from "../framework/io/validate/route";
import { GET as inspectSetup, POST as runSetup } from "../framework/setup/route";
import { GET as streamRunDataset } from "../programs/automation-studio/run-datasets/[projectId]/[runId]/[datasetId]/route";
import { GET as readStateAsset, PUT as writeStateAsset } from "../programs/automation-studio/state-assets/[projectId]/[sha256]/route";
import { GET as programDirectory } from "../programs/route";
import { GET as listRecordings } from "../recordings/route";
import { GET as billingStatus, POST as startCheckout } from "../platform/v1/commerce/checkout/route";
import { GET as readAudit } from "../security/audit/route";
import { GET as listEnvironments, POST as createEnvironment } from "../platform/v1/environments/route";
import { DELETE as deleteEnvironment } from "../platform/v1/environments/[environmentId]/route";
import { POST as startEnvironment } from "../platform/v1/environments/[environmentId]/start/route";
import { POST as stopEnvironment } from "../platform/v1/environments/[environmentId]/stop/route";
import { fixture, FIXTURE_SHA, INVITEE, routeRequest, type RouteCaller } from "./app-route-fixture";

/** The project-scoped calls name this project; `a-` projects are alice's, `b-` bob's. */
export type RouteProject = { projectId: string };

type RouteCall = (caller: RouteCaller, target: RouteProject) => Promise<Response>;

/** The environment the per-environment routes name. */
const ENVIRONMENT = { params: Promise.resolve({ environmentId: "env-fixture" }) };
const PNG = new Uint8Array([137, 80, 78, 71]);
const HTML = new TextEncoder().encode("<!doctype html><p>snapshot</p>");
/** A dummy password: the fixture accepts any re-proof. */
const PROOF = { password: "a dummy password" };

function authorizeConnection(caller: RouteCaller): Promise<Response> {
  const origin = "https://app.example.test";
  const request = { client_id: "fluxiq-browser-extension" as const, redirect_uri: `${origin}/connect/done`, code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM", code_challenge_method: "S256" as const, state: "fixture-state-0123456789", client_install_id: "fixture-install", client_label: "Fixture browser" };
  const form = connectRequestParams(request);
  const base = routeRequest(caller, "/api/connect/authorize", { method: "POST" });
  const evidence = createHmac("sha256", fixture.cookie ?? "no-session").update(`fluxiq-connect-consent-v1\0${form.toString()}`).digest("hex");
  form.set("decision", "approve");
  form.set("consent_evidence", evidence);
  const headers = new Headers(base.headers);
  fixture.cookieName = "__Host-fluxiq_session";
  if (fixture.cookie) headers.set("cookie", `${fixture.cookieName}=${fixture.cookie}`);
  headers.set("origin", origin);
  headers.set("content-type", "application/x-www-form-urlencoded");
  return connectAuthorize(new Request(`${origin}/api/connect/authorize`, { method: "POST", headers, body: form }));
}

function memberChange(action: string): RouteCall {
  return (caller) => changeMember(routeRequest(caller, "/api/accounts/member", { method: "POST", json: { action, userId: INVITEE.id, role: "read-only", proof: PROOF } }));
}

const FLUXNODE_EXPORT = {
  format: "fluxiq.fluxnode-flow",
  formatVersion: 1,
  name: "notes.today",
  specHash: FIXTURE_SHA,
  flowId: "flow-1",
  flowPath: "notes/today",
  flowVersion: 1,
  pinned: false,
  exportedAt: 1,
  flow: {}
};

function fluxNodeWrite(path: string, json: unknown): RouteCall {
  return (caller) => fluxNodePost(routeRequest(caller, `/api/fluxnode/v1${path}`, { method: "POST", json, headers: { "sec-fetch-site": "same-origin" } }));
}

/** Keyed `METHOD path` (and ` (variant)`), as the IAM table names the route. */
export const APP_ROUTE_CALLS: Readonly<Record<string, RouteCall>> = {
  "POST /api/connect/authorize": caller => authorizeConnection(caller),
  "GET /api/keys": caller => listKeys(routeRequest(caller, "/api/keys")),
  "POST /api/keys": caller => enrollKey(routeRequest(caller, "/api/keys", { method: "POST", json: { publicKey: "synthetic-public-key" } })),
  "DELETE /api/keys": caller => revokeKey(routeRequest(caller, "/api/keys", { method: "DELETE", json: { keyId: "fixture-key" } })),
  "POST /api/client-gateway/approve-pairing": (caller) => approvePairing(routeRequest(caller, "/api/client-gateway/approve-pairing", { method: "POST", json: { pairingCode: "123456" } })),
  "POST /api/client-gateway/dismiss-pairing": (caller) => dismissPairing(routeRequest(caller, "/api/client-gateway/dismiss-pairing", { method: "POST", json: { pairingCode: "123456" } })),
  "POST /api/client-gateway/automation-studio-context": (caller, target) =>
    setStudioContext(routeRequest(caller, "/api/client-gateway/automation-studio-context", { method: "POST", json: { activeProjectId: target.projectId, activeFlowId: `${target.projectId}-flow` } })),
  "POST /api/client-gateway/first-project": (caller) => firstProject(routeRequest(caller, "/api/client-gateway/first-project", { method: "POST" })),
  "GET /api/client-gateway/snapshot": (caller) => gatewaySnapshot(routeRequest(caller, "/api/client-gateway/snapshot")),
  "PUT /api/client-gateway/trace-artifacts/[sha256]": (caller) =>
    putTraceArtifact(routeRequest(caller, `/api/client-gateway/trace-artifacts/${FIXTURE_SHA}`, { method: "PUT", bytes: HTML, mediaType: "text/html" }), { params: Promise.resolve({ sha256: FIXTURE_SHA }) }),
  "GET /api/framework/setup": (caller) => inspectSetup(routeRequest(caller, "/api/framework/setup")),
  "POST /api/framework/setup (setup)": (caller) => runSetup(routeRequest(caller, "/api/framework/setup", { method: "POST", json: { action: "setup" } })),
  "POST /api/framework/setup (migrate)": (caller) => runSetup(routeRequest(caller, "/api/framework/setup", { method: "POST", json: { action: "migrate" } })),
  "POST /api/framework/setup (rollback-migration)": (caller) => runSetup(routeRequest(caller, "/api/framework/setup", { method: "POST", json: { action: "rollback-migration" } })),
  "GET /api/platform/v1/commerce/checkout": (caller) => billingStatus(routeRequest(caller, "/api/platform/v1/commerce/checkout")),
  "POST /api/platform/v1/commerce/checkout": (caller) => startCheckout(routeRequest(caller, "/api/platform/v1/commerce/checkout", { method: "POST", json: { planId: "fixture-plan" } })),
  "GET /api/framework/io": (caller) => inspectIo(routeRequest(caller, "/api/framework/io")),
  "POST /api/framework/io/validate": (caller) => validateIo(routeRequest(caller, "/api/framework/io/validate", { method: "POST", json: {} })),
  "GET /api/panel/changes": (caller) => panelChanges(routeRequest(caller, "/api/panel/changes")),
  "GET /api/programs": (caller) => programDirectory(routeRequest(caller, "/api/programs")),
  "GET /api/programs/automation-studio/run-datasets/[projectId]/[runId]/[datasetId]": (caller, target) =>
    streamRunDataset(routeRequest(caller, `/api/programs/automation-studio/run-datasets/${target.projectId}/run-1/rows?format=csv`), {
      params: Promise.resolve({ projectId: target.projectId, runId: "run-1", datasetId: "rows" })
    }),
  "GET /api/programs/automation-studio/state-assets/[projectId]/[sha256]": (caller, target) =>
    readStateAsset(routeRequest(caller, `/api/programs/automation-studio/state-assets/${target.projectId}/${FIXTURE_SHA}`), { params: Promise.resolve({ projectId: target.projectId, sha256: FIXTURE_SHA }) }),
  "PUT /api/programs/automation-studio/state-assets/[projectId]/[sha256]": (caller, target) =>
    writeStateAsset(routeRequest(caller, `/api/programs/automation-studio/state-assets/${target.projectId}/${FIXTURE_SHA}`, { method: "PUT", bytes: PNG }), {
      params: Promise.resolve({ projectId: target.projectId, sha256: FIXTURE_SHA })
    }),
  "GET /api/recordings": (caller) => listRecordings(routeRequest(caller, "/api/recordings")),
  "GET /api/accounts/members": (caller) => listMembers(routeRequest(caller, "/api/accounts/members")),
  "POST /api/accounts/invite": (caller) =>
    inviteMember(routeRequest(caller, "/api/accounts/invite", { method: "POST", json: { email: "new@example.test", displayName: "New", role: "read-only", proof: PROOF } })),
  "POST /api/accounts/member (set-role)": memberChange("set-role"),
  "POST /api/accounts/member (turn-off)": memberChange("turn-off"),
  "POST /api/accounts/member (turn-on)": memberChange("turn-on"),
  "POST /api/accounts/member (remove)": memberChange("remove"),
  "POST /api/accounts/member (resend-invite)": memberChange("resend-invite"),
  "POST /api/accounts/member (revoke-invite)": memberChange("revoke-invite"),
  "GET /api/security/audit": (caller) => readAudit(routeRequest(caller, "/api/security/audit")),
  "GET /api/platform/v1/environments": (caller) => listEnvironments(routeRequest(caller, "/api/platform/v1/environments")),
  "POST /api/platform/v1/environments": (caller) => createEnvironment(routeRequest(caller, "/api/platform/v1/environments", { method: "POST", json: { operationId: "fixture-create" } })),
  "POST /api/platform/v1/environments/[environmentId]/start": (caller) => startEnvironment(routeRequest(caller, "/api/platform/v1/environments/env-fixture/start", { method: "POST", json: { operationId: "fixture-start" } }), ENVIRONMENT),
  "POST /api/platform/v1/environments/[environmentId]/stop": (caller) => stopEnvironment(routeRequest(caller, "/api/platform/v1/environments/env-fixture/stop", { method: "POST", json: { operationId: "fixture-stop" } }), ENVIRONMENT),
  "DELETE /api/platform/v1/environments/[environmentId]": (caller) => deleteEnvironment(routeRequest(caller, "/api/platform/v1/environments/env-fixture?operationId=fixture-delete", { method: "DELETE" }), ENVIRONMENT),
  "POST /api/fluxnode/v1/[...path] (specs)": fluxNodeWrite("/specs", { spec: { name: "notes.today", runtime: "web", goal: "Read notes", start: "https://notes.example", scope: { sites: ["notes.example"], acts: [] } } }),
  "POST /api/fluxnode/v1/[...path] (runs)": fluxNodeWrite("/runs", { name: "notes.today" }),
  "GET /api/fluxnode/v1/[...path] (runs)": (caller) => fluxNodeGet(routeRequest(caller, "/api/fluxnode/v1/runs")),
  "GET /api/fluxnode/v1/[...path] (run)": (caller) => fluxNodeGet(routeRequest(caller, "/api/fluxnode/v1/runs/run_1")),
  "GET /api/fluxnode/v1/[...path] (runEvents)": (caller) => fluxNodeGet(routeRequest(caller, "/api/fluxnode/v1/runs/run_1/events")),
  "POST /api/fluxnode/v1/[...path] (runAnswers)": fluxNodeWrite("/runs/run_1/answers", { type: "person_answer", eventId: "event_1", outcome: "done" }),
  "POST /api/fluxnode/v1/[...path] (runStop)": fluxNodeWrite("/runs/run_1/stop", {}),
  "POST /api/fluxnode/v1/[...path] (runControl)": fluxNodeWrite("/runs/run_1/control", { action: "take_over" }),
  "POST /api/fluxnode/v1/[...path] (fluxNodeExport)": fluxNodeWrite("/fluxnodes/notes.today/export", {}),
  "GET /api/fluxnode/v1/[...path] (runEvidence)": (caller) => fluxNodeGet(routeRequest(caller, "/api/fluxnode/v1/runs/run_1/evidence")),
  "POST /api/fluxnode/v1/[...path] (flowImport)": fluxNodeWrite("/flows/import", { flow: FLUXNODE_EXPORT }),
  "POST /api/fluxnode/v1/[...path] (flowExport)": (caller, target) => fluxNodePost(routeRequest(caller, "/api/fluxnode/v1/flows/export", { method: "POST", json: { flowId: "flow-1", home: { projectId: target.projectId } }, headers: { "sec-fetch-site": "same-origin" } })),
  "GET /api/fluxnode/v1/[...path] (recordings)": (caller) => fluxNodeGet(routeRequest(caller, "/api/fluxnode/v1/recordings")),
  "POST /api/fluxnode/v1/[...path] (recordingsStart)": fluxNodeWrite("/recordings/start", { description: "Step 1" }),
  "POST /api/fluxnode/v1/[...path] (recordingsStop)": fluxNodeWrite("/recordings/stop", {}),
  "POST /api/fluxnode/v1/[...path] (recordingDescribe)": fluxNodeWrite("/recordings/rec-1/describe", { name: "Checkout" }),
  "POST /api/fluxnode/v1/[...path] (recordingsDelete)": fluxNodeWrite("/recordings/delete", { recordingIds: ["rec-1"] }),
  "GET /api/panel/settings (behaviour)": (caller, target) => getSettings(routeRequest(caller, `/api/panel/settings?kind=behaviour&projectId=${target.projectId}`)),
  "GET /api/panel/settings (access)": (caller, target) => getSettings(routeRequest(caller, `/api/panel/settings?kind=access&projectId=${target.projectId}`)),
  "PUT /api/panel/settings (behaviour-workspace)": (caller) => setSettings(routeRequest(caller, "/api/panel/settings", { method: "PUT", json: { scope: "workspace", values: { offlineEngine: false } } })),
  "PUT /api/panel/settings (behaviour-project)": (caller, target) => setSettings(routeRequest(caller, "/api/panel/settings", { method: "PUT", json: { scope: "project", projectId: target.projectId, values: { recordings: false } } })),
  "PUT /api/panel/settings (access-workspace)": (caller) => setSettings(routeRequest(caller, "/api/panel/settings", { method: "PUT", json: { scope: "workspace", values: { "permissions.askAtStart": "always" } } })),
  "PUT /api/panel/settings (access-project)": (caller, target) => setSettings(routeRequest(caller, "/api/panel/settings", { method: "PUT", json: { scope: "project", projectId: target.projectId, values: { "permissions.askAtStart": "always" } } }))
};

