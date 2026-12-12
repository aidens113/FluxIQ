// Parity of the app routes' IAM decisions (t803-H2): on the `local` profile
// every route allows and refuses exactly as its permission check did, for
// today's admin and viewer by cookie and for a paired client approved by each.
// The expectations are today's checks written out by hand, not derived from
// the IAM table, so a table entry that drifts from today fails here.

import { bindServerSettings, GlobalProgramApiRegistry } from "fluxiq";
import { IAM_USER_ACCESS } from "fluxiq/platform";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", async () => (await import("./app-route-fixture")).nextHeadersMock());
vi.mock("../../../lib/fluxiq", async () => (await import("./app-route-fixture")).fluxiqModuleMock());
vi.mock("../../../server/provisioning-listener", async () => (await import("./app-route-fixture")).provisioningListenerMock());
vi.mock("../security/server/platform-audit-reader", async () => (await import("./app-route-fixture")).platformAuditReaderMock());
vi.mock("../../../server/key-sessions/service", async () => (await import("./app-route-fixture")).keySessionServiceMock());
vi.mock("../../../server/connect/service", async () => (await import("./app-route-fixture")).connectServiceMock());

import { APP_ROUTE_IAM_CONTRACTS } from "../../../lib/app-route-iam";
import { POST as callProgram } from "../programs/[programId]/[endpoint]/route";
import { APP_ROUTE_CALLS } from "./app-route-calls";
import { fixture, outcome, routeRequest, type RouteCaller } from "./app-route-fixture";

type Expected = "allowed" | "unauthenticated" | "unavailable" | `forbidden: ${string}`;
type Row = readonly [admin: Expected, viewer: Expected, pairedByAdmin: Expected, pairedByViewer: Expected];

const CALLERS: readonly RouteCaller[] = [
  { kind: "cookie", person: "admin" },
  { kind: "cookie", person: "viewer" },
  { kind: "token", person: "admin" },
  { kind: "token", person: "viewer" }
];

const COOKIE_ONLY_READ: Row = ["allowed", "allowed", "unauthenticated", "unauthenticated"];
const SELECTED_PANEL_READ: Row = ["allowed", "allowed", "forbidden: This endpoint is not available to a paired client.", "forbidden: This endpoint is not available to a paired client."];
const UNBILLED: Row = ["unavailable", "unavailable", "unavailable", "unavailable"];
const needs = (permission: string): Row => ["allowed", `forbidden: Permission required: ${permission}`, "unauthenticated", "unauthenticated"];
const selectedNeeds = (permission: string): Row => ["allowed", `forbidden: Permission required: ${permission}`, SELECTED_PANEL_READ[2], SELECTED_PANEL_READ[3]];
const fluxNodeNeeds = (permission: string): Row => ["allowed", `forbidden: Permission required: ${permission}`, "allowed", `forbidden: Permission required: ${permission}`];

// Today's checks, route by route: the permission each read, and whether it took a token.
const TODAY: Readonly<Record<string, Row>> = {
  "POST /api/connect/authorize": ["unavailable", "unavailable", "unavailable", "unavailable"],
  "GET /api/keys": COOKIE_ONLY_READ,
  "POST /api/keys": COOKIE_ONLY_READ,
  "DELETE /api/keys": COOKIE_ONLY_READ,
  "POST /api/client-gateway/approve-pairing": selectedNeeds("runtime.control"),
  "POST /api/client-gateway/dismiss-pairing": selectedNeeds("runtime.control"),
  // Changed in t1095, not a check that existed before: the person's current project is one value the panel
  // and every client share, so a paired client may set it for itself (decided on the project, kept to a
  // project it was connected for). The panel still needs runtime.control.
  "POST /api/client-gateway/automation-studio-context": ["allowed", "forbidden: Permission required: runtime.control", "allowed", "allowed"],
  // The registry's own check on making the project is the one that decides; here a caller may only ask.
  // Since t1095 the panel's chat asks too, as a browser's does: every chat belongs to a project.
  "POST /api/client-gateway/first-project": ["allowed", "allowed", "allowed", "allowed"],
  "GET /api/client-gateway/snapshot": ["allowed", "allowed", "allowed", "allowed"],
  "PUT /api/client-gateway/trace-artifacts/[sha256]": ["forbidden: This endpoint is not available to a panel caller.", "forbidden: This endpoint is not available to a panel caller.", "allowed", "allowed"],
  "GET /api/framework/setup": SELECTED_PANEL_READ,
  "POST /api/framework/setup (setup)": selectedNeeds("programs.write"),
  "POST /api/framework/setup (migrate)": selectedNeeds("programs.write"),
  "POST /api/framework/setup (rollback-migration)": selectedNeeds("programs.write"),
  // A server that bills nothing (the fixture has no commerce configuration) answers 404 before the caller is looked at, whoever asks.
  "GET /api/platform/v1/commerce/checkout": UNBILLED,
  "POST /api/platform/v1/commerce/checkout": UNBILLED,
  "GET /api/framework/io": SELECTED_PANEL_READ,
  "POST /api/framework/io/validate": SELECTED_PANEL_READ,
  // New in t920, not a check that existed before: a panel caller with programs.read, and a paired client as the snapshot serves it.
  "GET /api/panel/changes": ["allowed", "allowed", "allowed", "allowed"],
  "GET /api/programs": SELECTED_PANEL_READ,
  "GET /api/programs/automation-studio/run-datasets/[projectId]/[runId]/[datasetId]": SELECTED_PANEL_READ,
  "GET /api/programs/automation-studio/state-assets/[projectId]/[sha256]": SELECTED_PANEL_READ,
  "PUT /api/programs/automation-studio/state-assets/[projectId]/[sha256]": ["allowed", "forbidden: Permission required: programs.write", "allowed", "allowed"],
  "GET /api/recordings": ["allowed", "allowed", "allowed", "allowed"],
  // People and the activity log: only someone who manages people, and only by cookie.
  "GET /api/accounts/members": selectedNeeds("identity.manage"),
  "POST /api/accounts/invite": needs("identity.manage"),
  "POST /api/accounts/member (set-role)": needs("identity.manage"),
  "POST /api/accounts/member (turn-off)": needs("identity.manage"),
  "POST /api/accounts/member (turn-on)": needs("identity.manage"),
  "POST /api/accounts/member (remove)": needs("identity.manage"),
  "POST /api/accounts/member (resend-invite)": needs("identity.manage"),
  "POST /api/accounts/member (revoke-invite)": needs("identity.manage"),
  "GET /api/security/audit": selectedNeeds("identity.manage"),
  // Dedicated browsers: a server that bills nothing answers 404 before any decision, as checkout does.
  "GET /api/platform/v1/environments": UNBILLED,
  "POST /api/platform/v1/environments": UNBILLED,
  "POST /api/platform/v1/environments/[environmentId]/start": UNBILLED,
  "POST /api/platform/v1/environments/[environmentId]/stop": UNBILLED,
  "DELETE /api/platform/v1/environments/[environmentId]": UNBILLED,
  // FluxNode API (t1114 B5): panel and paired client callers alike need the endpoint's permission.
  "POST /api/fluxnode/v1/[...path] (specs)": fluxNodeNeeds("flows.write"),
  "POST /api/fluxnode/v1/[...path] (runs)": fluxNodeNeeds("runtime.control"),
  "GET /api/fluxnode/v1/[...path] (runs)": ["allowed", "allowed", "allowed", "allowed"],
  "GET /api/fluxnode/v1/[...path] (run)": ["allowed", "allowed", "allowed", "allowed"],
  "GET /api/fluxnode/v1/[...path] (runEvents)": ["allowed", "allowed", "allowed", "allowed"],
  "POST /api/fluxnode/v1/[...path] (runAnswers)": fluxNodeNeeds("runtime.control"),
  "POST /api/fluxnode/v1/[...path] (runStop)": fluxNodeNeeds("runtime.control"),
  "POST /api/fluxnode/v1/[...path] (runControl)": fluxNodeNeeds("runtime.control"),
  "POST /api/fluxnode/v1/[...path] (fluxNodeExport)": fluxNodeNeeds("flows.write"),
  "GET /api/fluxnode/v1/[...path] (runEvidence)": ["allowed", "allowed", "allowed", "allowed"],
  "POST /api/fluxnode/v1/[...path] (flowImport)": fluxNodeNeeds("flows.write"),
  "POST /api/fluxnode/v1/[...path] (flowExport)": fluxNodeNeeds("flows.write"),
  "GET /api/fluxnode/v1/[...path] (recordings)": ["allowed", "allowed", "allowed", "allowed"],
  "POST /api/fluxnode/v1/[...path] (recordingsStart)": fluxNodeNeeds("runtime.control"),
  "POST /api/fluxnode/v1/[...path] (recordingsStop)": fluxNodeNeeds("runtime.control"),
  "POST /api/fluxnode/v1/[...path] (recordingDescribe)": fluxNodeNeeds("runtime.control"),
  "POST /api/fluxnode/v1/[...path] (recordingsDelete)": fluxNodeNeeds("runtime.control"),
  // Panel unified settings (settings plan, E7): configuration belongs to the panel caller only, with separate behaviour & access actions.
  "GET /api/panel/settings (behaviour)": SELECTED_PANEL_READ,
  "GET /api/panel/settings (access)": selectedNeeds("identity.manage"),
  "PUT /api/panel/settings (behaviour-workspace)": selectedNeeds("programs.write"),
  "PUT /api/panel/settings (behaviour-project)": selectedNeeds("flows.write"),
  "PUT /api/panel/settings (access-workspace)": selectedNeeds("identity.manage"),
  "PUT /api/panel/settings (access-project)": selectedNeeds("identity.manage")
};

const PEOPLE_AND_ACTIVITY = APP_ROUTE_IAM_CONTRACTS.filter((contract) => contract.path.startsWith("/api/accounts/") || contract.path === "/api/security/audit").map(key);

function key(contract: (typeof APP_ROUTE_IAM_CONTRACTS)[number]): string {
  return `${contract.method} ${contract.path}${contract.variant === undefined ? "" : ` (${contract.variant})`}`;
}

async function observed(response: Response): Promise<Expected> {
  const seen = await outcome(response);
  return seen.outcome === "forbidden" ? `forbidden: ${seen.error ?? ""}` : seen.outcome;
}

beforeEach(() => {
  fixture.registry = new GlobalProgramApiRegistry();
  fixture.tenancy = "single";
  bindServerSettings({ values: { "server.profile": "local", "server.publicOrigin": "https://app.example.test" } });
  vi.stubEnv("FLUXIQ_PROFILE", "local");
  vi.stubEnv("FLUXIQ_PUBLIC_ORIGIN", "https://app.example.test");
  vi.stubEnv("FLUXIQ_INSTANCE_ID", "synthetic-matrix-instance");
});
afterEach(() => {
  bindServerSettings({});
  vi.unstubAllEnvs();
});

describe("app route IAM parity on the local profile", () => {
  it("has a call and today's expectation for every route in the IAM table, and nothing else", () => {
    const keys = APP_ROUTE_IAM_CONTRACTS.map(key).sort();
    expect(Object.keys(APP_ROUTE_CALLS).sort()).toEqual(keys);
    expect(Object.keys(TODAY).sort()).toEqual(keys);
  });

  for (const contract of APP_ROUTE_IAM_CONTRACTS) {
    const name = key(contract);
    it(`${name} allows and refuses as today`, async () => {
      const call = APP_ROUTE_CALLS[name];
      const row = TODAY[name];
      if (!call || !row) throw new Error(`${name} has no call or expectation`);
      const seen: Expected[] = [];
      for (const caller of CALLERS) seen.push(await observed(await call(caller, { projectId: "project-1" })));
      expect(seen).toEqual(row);
    });
  }

  it("runs the people and activity routes to their end for an administrator, not merely past the decision", async () => {
    for (const name of PEOPLE_AND_ACTIVITY) {
      const response = await APP_ROUTE_CALLS[name]!({ kind: "cookie", person: "admin" }, { projectId: "project-1" });
      expect([name, response.status]).toEqual([name, 200]);
    }
  });

  it("decides a self-hosted registry exactly as a local one", async () => {
    fixture.registry = new GlobalProgramApiRegistry({ iam: { profile: "self-hosted" } });
    bindServerSettings({ values: { "server.profile": "self-hosted", "server.publicOrigin": "https://app.example.test" } });
    vi.stubEnv("FLUXIQ_PROFILE", "self-hosted");
    for (const contract of APP_ROUTE_IAM_CONTRACTS) {
      const name = key(contract);
      const seen: Expected[] = [];
      for (const caller of CALLERS) seen.push(await observed(await APP_ROUTE_CALLS[name]!(caller, { projectId: "project-1" })));
      expect([name, ...seen]).toEqual([name, ...TODAY[name]!]);
    }
  });
});

describe("new self-service route rows on service", () => {
  const routes = ["POST /api/connect/authorize", "GET /api/keys", "POST /api/keys", "DELETE /api/keys"];
  function service(allow: boolean) {
    fixture.tenancy = "multi";
    bindServerSettings({ values: { "server.profile": "service", "server.publicOrigin": "https://app.example.test" } });
    vi.stubEnv("FLUXIQ_PROFILE", "service");
    fixture.registry = new GlobalProgramApiRegistry({ iam: { profile: "service", workspaceId: "workspace-main", source: {
      resolvePolicySet: async () => ({ identity: allow ? [IAM_USER_ACCESS] : [], guardrails: [], sessions: [], boundary: null }),
      getRole: async () => null
    } } });
  }

  it.each(routes)("%s runs its real cookie/tenant IAM authority and refuses a bearer-only caller", async name => {
    service(true);
    const response = await APP_ROUTE_CALLS[name]!({ kind: "cookie", person: "alice" }, { projectId: "a-project" });
    expect(response.status).toBe(name === "POST /api/connect/authorize" ? 303 : name === "POST /api/keys" ? 201 : 200);
    const unsupported = await APP_ROUTE_CALLS[name]!({ kind: "token", person: "alice" }, { projectId: "a-project" });
    expect(unsupported.status).toBe(401);
  });

  it.each(routes)("%s preserves an actual tenant IAM deny", async name => {
    service(false);
    const response = await APP_ROUTE_CALLS[name]!({ kind: "cookie", person: "alice" }, { projectId: "a-project" });
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: name === "POST /api/connect/authorize" ? "invalid_grant" : "key.forbidden" });
  });
});

describe("the program route on the local profile", () => {
  // Decided by the registry's `call`, by each registration's permission; the
  // route only names the channel. Two allowlisted endpoints, stubbed.
  function register(registry: GlobalProgramApiRegistry): void {
    registry.register({ programId: "automation-studio", endpoint: "list-flow-summaries", permission: "programs.read", classification: "read", handler: () => ({ ok: true, payload: {} }) });
    registry.register({ programId: "automation-studio", endpoint: "generate-recording-proposal", permission: "flows.write", classification: "authoring", handler: () => ({ ok: true, payload: {} }) });
  }

  async function program(caller: RouteCaller, endpoint: string): Promise<Expected> {
    const response = await callProgram(routeRequest(caller, `/api/programs/automation-studio/${endpoint}`, { method: "POST", json: {} }), { params: Promise.resolve({ programId: "automation-studio", endpoint }) });
    return observed(response);
  }

  it("allows and refuses as the registration's permission did, by cookie and by token", async () => {
    const registry = new GlobalProgramApiRegistry();
    register(registry);
    fixture.registry = registry;
    const read: Expected[] = [];
    const write: Expected[] = [];
    for (const caller of CALLERS) {
      read.push(await program(caller, "list-flow-summaries"));
      write.push(await program(caller, "generate-recording-proposal"));
    }
    expect(read).toEqual(["allowed", "allowed", "allowed", "allowed"]);
    expect(write).toEqual(["allowed", "forbidden: Permission required: flows.write", "allowed", "forbidden: Permission required: flows.write"]);
  });
});
