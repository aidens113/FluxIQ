import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { IAM_APP_ROUTE_ACTIONS } from "fluxiq/platform";
import { FLUXNODE_API_METHODS } from "fluxiq/server";
import { describe, expect, it } from "vitest";
import { APP_ROUTE_IAM_CONTRACTS, APP_ROUTE_PAIRED_CLIENT_PERMISSIONS, APP_ROUTES_DECIDED_BY_REGISTRY, appRouteIamContract } from "..";

const API_ROOT = fileURLToPath(new URL("../../../app/api", import.meta.url));
// Login and logout stay unauthenticated (lane A); discovery is not an app route of this lane.
const UNAUTHENTICATED = ["auth", "discovery"];
// These exact endpoints authenticate their own proof, never a panel cookie or submitted actor.
// Self-forget only reduces credential authority; it does not require a live content/IAM session.
// The payment provider's webhook proves itself by the provider's signature over the raw body.
const PUBLIC_PROOF_ROUTES = new Set(["POST /api/keys/session", "POST /api/connect/token", "POST /api/connect/revoke", "POST /api/client-gateway/forget-pairing", "POST /api/platform/v1/commerce/webhook",
  // The compute host agent's routes prove themselves by an enrolment token or a signature of the host's key, never by a person.
  "GET /api/platform/v1/compute/challenge", "GET /api/platform/v1/compute/agent-image", "POST /api/platform/v1/compute/enrol", "POST /api/platform/v1/compute/hosts/[hostId]/credential"]);
const PERMISSIONS = new Set(["programs.read", "programs.write", "flows.write", "runtime.control", "compute.control", "identity.manage", "data.manage", "secrets.manage", "none"]);

function routeFiles(directory: string, found: string[] = []): string[] {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const target = path.join(directory, entry.name);
    if (entry.isDirectory() && entry.name !== "tests") routeFiles(target, found);
    else if (entry.isFile() && entry.name === "route.ts") found.push(target);
  }
  return found;
}

/** Every `METHOD /api/...` an authenticated route file exports. */
function exportedRoutes(): string[] {
  const routes: string[] = [];
  for (const file of routeFiles(API_ROOT)) {
    const relative = path.relative(API_ROOT, path.dirname(file)).split(path.sep);
    if (UNAUTHENTICATED.includes(relative[0] ?? "")) continue;
    const route = `/api/${relative.join("/")}`;
    for (const match of readFileSync(file, "utf8").matchAll(/export\s+(?:async\s+function|const)\s+(GET|POST|PUT|PATCH|DELETE)\b/gu)) {
      const operation = `${match[1]} ${route}`;
      if (!PUBLIC_PROOF_ROUTES.has(operation)) routes.push(operation);
    }
  }
  return routes.sort();
}

describe("the app route IAM table", () => {
  it("classifies every authenticated route and method, once, here or as decided by the registry", () => {
    const classified = [
      ...APP_ROUTE_IAM_CONTRACTS.map((contract) => `${contract.method} ${contract.path}`),
      ...APP_ROUTES_DECIDED_BY_REGISTRY.flatMap((route) => route.methods.map((method) => `${method} ${route.path}`))
    ];
    expect([...new Set(classified)].sort()).toEqual(exportedRoutes());
    const keys = APP_ROUTE_IAM_CONTRACTS.map((contract) => `${contract.method} ${contract.path} ${contract.variant ?? ""}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("names each action <service>:<PascalCase>, framework operations under ops on the framework's program", () => {
    for (const contract of APP_ROUTE_IAM_CONTRACTS) {
      expect(contract.action).toMatch(/^(studio|secrets|gateway|iam|ops|platform):[A-Z][A-Za-z0-9]*$/u);
      const framework = contract.path.startsWith("/api/framework/");
      expect([contract.path, contract.action.startsWith("ops:")]).toEqual([contract.path, framework]);
      if (framework) expect([contract.path, contract.programId, contract.resource.of({})]).toEqual([contract.path, "framework", { kind: "program" }]);
    }
  });

  it("requires of each caller one permission, or none", () => {
    for (const contract of APP_ROUTE_IAM_CONTRACTS) {
      const callers = Object.entries(contract.callers);
      expect(callers.length).toBeGreaterThan(0);
      for (const [caller, permission] of callers) {
        expect(["panel", "paired-client", "api-key"]).toContain(caller);
        expect(PERMISSIONS.has(permission)).toBe(true);
      }
    }
  });

  it("lets a paired client reach no route that asks for a secret or identity permission or action", () => {
    const paired = APP_ROUTE_IAM_CONTRACTS.filter((contract) => "paired-client" in contract.callers);
    expect(paired.length).toBeGreaterThan(0);
    for (const contract of paired) {
      const permission = contract.callers["paired-client"];
      expect([contract.path, permission === "none" || APP_ROUTE_PAIRED_CLIENT_PERMISSIONS.includes(permission!)]).toEqual([contract.path, true]);
      expect([contract.path, /^(secrets|iam):/u.test(contract.action)]).toEqual([contract.path, false]);
    }
    expect(APP_ROUTE_PAIRED_CLIENT_PERMISSIONS).not.toContain("secrets.manage");
    expect(APP_ROUTE_PAIRED_CLIENT_PERMISSIONS).not.toContain("identity.manage");
  });

  it("throws for a route that is not classified", () => {
    expect(() => appRouteIamContract("POST", "/api/framework/setup", "erase")).toThrow(/Unclassified app route/u);
    expect(() => appRouteIamContract("GET", "/api/elsewhere")).toThrow(/Unclassified app route/u);
    expect(appRouteIamContract("POST", "/api/framework/setup", "migrate").action).toBe("ops:MigrateFrameworkStorage");
  });

  it("classifies consent and key management as the signed-in caller's own account", () => {
    for (const [method, path, action] of [["POST", "/api/connect/authorize", "gateway:ApprovePairing"], ["GET", "/api/keys", "iam:ListApiKeys"], ["POST", "/api/keys", "iam:EnrollApiKey"], ["DELETE", "/api/keys", "iam:RevokeApiKey"]] as const) {
      const contract = appRouteIamContract(method, path);
      expect(contract.action).toBe(action);
      expect(contract.callers).toEqual({ panel: "none" });
      expect(contract.resource.of({ userId: "forged-body-user" })).toEqual({ kind: "user", self: true });
    }
    for (const operation of PUBLIC_PROOF_ROUTES) {
      const [method, path] = operation.split(" ");
      const agentRoute = path!.startsWith("/api/platform/v1/compute/");
      expect(agentRoute ? ["GET", "POST"] : ["POST"]).toContain(method);
      expect(["/api/keys/session", "/api/connect/token", "/api/connect/revoke", "/api/client-gateway/forget-pairing", "/api/platform/v1/commerce/webhook", "/api/platform/v1/compute/challenge", "/api/platform/v1/compute/agent-image", "/api/platform/v1/compute/enrol", "/api/platform/v1/compute/hosts/[hostId]/credential"]).toContain(path);
    }
  });

  it("takes each route's resources from its request, the narrowest it names", () => {
    const of = (method: "GET" | "POST" | "PUT", route: string, input: Record<string, unknown> = {}) => appRouteIamContract(method, route).resource.of(input);
    expect(of("GET", "/api/programs/automation-studio/run-datasets/[projectId]/[runId]/[datasetId]", { projectId: "p", datasetId: "d" })).toEqual({ kind: "project-child", projectId: "p", child: "dataset", childId: "d" });
    expect(of("PUT", "/api/programs/automation-studio/state-assets/[projectId]/[sha256]", { projectId: "p" })).toEqual({ kind: "project", projectId: "p" });
    expect(of("PUT", "/api/client-gateway/trace-artifacts/[sha256]", { trustedClientId: "t" })).toEqual({ kind: "client", clientId: "t" });
    expect(of("POST", "/api/client-gateway/approve-pairing", { pairingCode: "123456" })).toEqual({ kind: "user", self: true });
    const context = "/api/client-gateway/automation-studio-context";
    expect(of("POST", context, { activeProjectId: "p", activeFlowId: "f" })).toEqual({ kind: "project-child", projectId: "p", child: "flow", childId: "f" });
    expect(of("POST", context, { activeProjectId: "p", activeFlowId: null })).toEqual({ kind: "project", projectId: "p" });
    expect(of("POST", context, { activeProjectId: null })).toEqual({ kind: "user", self: true });
    for (const route of ["/api/recordings", "/api/client-gateway/snapshot", "/api/panel/changes", "/api/programs", "/api/accounts/members", "/api/security/audit"]) expect(of("GET", route)).toEqual({ kind: "workspace" });
    expect(of("POST", "/api/accounts/invite")).toEqual({ kind: "workspace" });
    for (const variant of ["set-role", "turn-off", "turn-on", "remove", "resend-invite", "revoke-invite"]) {
      expect(appRouteIamContract("POST", "/api/accounts/member", variant).resource.of({ userId: "u1" })).toEqual({ kind: "user", userId: "u1" });
    }
  });

  it("decides people and the activity log by identity.manage, for a panel caller only", () => {
    const managed = APP_ROUTE_IAM_CONTRACTS.filter((contract) => contract.path.startsWith("/api/accounts/") || contract.path === "/api/security/audit");
    expect(managed).toHaveLength(9);
    for (const contract of managed) expect([contract.path, contract.variant, contract.callers, contract.action.startsWith("iam:")]).toEqual([contract.path, contract.variant, { panel: "identity.manage" }, true]);
  });

  it("decides the hosted plans as the workspace's own administration, for a signed-in panel caller only, never under platform", () => {
    const status = appRouteIamContract("GET", "/api/platform/v1/commerce/checkout");
    const start = appRouteIamContract("POST", "/api/platform/v1/commerce/checkout");
    expect([status.action, start.action]).toEqual(["iam:GetBillingStatus", "iam:StartCheckout"]);
    for (const contract of [status, start]) {
      expect(contract.callers).toEqual({ panel: "none" });
      expect(contract.resource.of({ workspaceId: "forged", planId: "browser" })).toEqual({ kind: "workspace" });
    }
  });

  it("decides the hosted dedicated browsers as the workspace's own administration, for a signed-in panel caller only, never under platform", () => {
    const routes = [
      ["GET", "/api/platform/v1/environments", "iam:ListEnvironments"],
      ["POST", "/api/platform/v1/environments", "iam:CreateEnvironment"],
      ["POST", "/api/platform/v1/environments/[environmentId]/start", "iam:StartEnvironment"],
      ["POST", "/api/platform/v1/environments/[environmentId]/stop", "iam:StopEnvironment"],
      ["DELETE", "/api/platform/v1/environments/[environmentId]", "iam:DeleteEnvironment"]
    ] as const;
    for (const [method, route, action] of routes) {
      const contract = appRouteIamContract(method, route);
      expect([route, contract.action, contract.callers]).toEqual([route, action, { panel: "none" }]);
      expect(contract.resource.of({ workspaceId: "forged", environmentId: "env-1" })).toEqual({ kind: "workspace" });
    }
  });

  it("decides every FluxNode endpoint and method, the same for each of the three credentials, on the workspace", () => {
    const fluxNode = APP_ROUTE_IAM_CONTRACTS.filter((contract) => contract.path === "/api/fluxnode/v1/[...path]");
    const expected = Object.entries(FLUXNODE_API_METHODS).flatMap(([endpoint, methods]) => methods.map((method) => `${method} ${endpoint}`)).sort();
    expect(fluxNode.map((contract) => `${contract.method} ${contract.variant}`).sort()).toEqual(expected);
    for (const contract of fluxNode) {
      const permission = contract.callers.panel;
      expect([contract.variant, contract.callers]).toEqual([contract.variant, { panel: permission, "paired-client": permission, "api-key": permission }]);
      expect([contract.variant, contract.method === "GET" ? permission === "programs.read" : permission !== "programs.read"]).toEqual([contract.variant, true]);
      expect(contract.resource.of({ runId: "forged", projectId: "forged" })).toEqual({ kind: "workspace" });
    }
    expect(APP_ROUTE_IAM_CONTRACTS.filter((contract) => "api-key" in contract.callers).every((contract) => contract.path === "/api/fluxnode/v1/[...path]")).toBe(true);
  });

  it("decides the panel's settings for a panel caller only, with separate actions for behaviour and access", () => {
    expect(appRouteIamContract("GET", "/api/panel/settings", "behaviour").resource.of({ projectId: "p" })).toEqual({ kind: "project", projectId: "p" });
    expect(appRouteIamContract("GET", "/api/panel/settings", "behaviour").resource.of({})).toEqual({ kind: "workspace" });
    expect(appRouteIamContract("GET", "/api/panel/settings", "access")).toMatchObject({ callers: { panel: "identity.manage" }, action: "iam:GetAccessSettings" });
    expect(appRouteIamContract("PUT", "/api/panel/settings", "behaviour-workspace")).toMatchObject({ callers: { panel: "programs.write" }, action: "studio:SetWorkspaceSettings" });
    const behaviourProject = appRouteIamContract("PUT", "/api/panel/settings", "behaviour-project");
    expect([behaviourProject.callers, behaviourProject.resource.of({ projectId: "p" })]).toEqual([{ panel: "flows.write" }, { kind: "project", projectId: "p" }]);
    expect(appRouteIamContract("PUT", "/api/panel/settings", "access-workspace")).toMatchObject({ callers: { panel: "identity.manage" }, action: "iam:SetWorkspaceAccessSettings" });
    const accessProject = appRouteIamContract("PUT", "/api/panel/settings", "access-project");
    expect([accessProject.callers, accessProject.resource.of({ projectId: "p" })]).toEqual([{ panel: "identity.manage" }, { kind: "project", projectId: "p" }]);
  });

  it("decides the compute management routes under platform for a signed-in panel caller only, never an API key, on the workspace", () => {
    const compute = APP_ROUTE_IAM_CONTRACTS.filter((contract) => contract.path.startsWith("/api/platform/v1/compute/"));
    expect(compute).toHaveLength(20);
    for (const contract of compute) {
      expect([contract.path, contract.action.startsWith("platform:"), contract.callers]).toEqual([contract.path, true, { panel: "none" }]);
      expect(contract.resource.of({ workspaceId: "forged", hostId: "h" })).toEqual({ kind: "workspace" });
    }
    // A pool is decided as enrolled or provisioned: the first by managing hosts, the second by managing cloud accounts.
    expect(appRouteIamContract("PUT", "/api/platform/v1/compute/pools", "enrolled").action).toBe("platform:SaveEnrolledComputePool");
    expect(appRouteIamContract("PUT", "/api/platform/v1/compute/pools", "provisioned").action).toBe("platform:SaveProvisionedComputePool");
    expect(() => appRouteIamContract("PUT", "/api/platform/v1/compute/pools")).toThrow(/Unclassified app route/u);
  });

  it("decides each app route the IAM catalog registers by the action the catalog names for it, variant and all", () => {
    expect(IAM_APP_ROUTE_ACTIONS.length).toBeGreaterThan(0);
    for (const registered of IAM_APP_ROUTE_ACTIONS) {
      const contract = appRouteIamContract(registered.method as "GET" | "POST" | "PUT" | "DELETE", registered.path, registered.variant);
      expect([registered.method, registered.path, registered.variant, contract.action]).toEqual([registered.method, registered.path, registered.variant, registered.action]);
      // A catalog route the read-only policy grants is one every caller of the route reads with `programs.read`.
      if (registered.permission !== undefined) expect([registered.action, Object.values(contract.callers)]).toEqual([registered.action, Object.values(contract.callers).map(() => registered.permission)]);
    }
  });

  it("registers every FluxNode endpoint in the IAM catalog, so the policy editor, the simulator and the read-only policy know them", () => {
    const fluxNode = APP_ROUTE_IAM_CONTRACTS.filter((contract) => contract.path === "/api/fluxnode/v1/[...path]");
    const registered = IAM_APP_ROUTE_ACTIONS.filter((route) => route.path === "/api/fluxnode/v1/[...path]");
    expect(registered.map((route) => `${route.method} ${route.variant} ${route.action}`).sort()).toEqual(fluxNode.map((contract) => `${contract.method} ${contract.variant} ${contract.action}`).sort());
    // Exactly the reads are named for the read-only policy.
    expect(registered.filter((route) => route.permission === "programs.read").map((route) => route.action).sort()).toEqual(fluxNode.filter((contract) => contract.callers.panel === "programs.read").map((contract) => contract.action).sort());
  });
});
