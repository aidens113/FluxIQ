import { describe, expect, it } from "vitest";
import { IamCatalogSourceLimitError, generateIamActionCatalog, iamActionsWithPermission, iamDestructiveActions, iamProgramService, renderIamActionCatalogModule } from "../index.ts";

const reg = (programId: string, endpoint: string, classification = "read", permission = "programs.read") => ({ programId, endpoint, permission, classification });

describe("generateIamActionCatalog", () => {
  it("maps programs to services, applies overrides and flags destructive", () => {
    const { catalog, undeclaredResources } = generateIamActionCatalog([
      reg("identity-access", "create-user", "authoring", "identity.manage"),
      reg("automation-studio", "list-projects"),
      reg("secret-keys", "delete-key", "program-gated", "secrets.manage"),
      reg("runtime", "status")
    ]);
    const byAction = Object.fromEntries(catalog.map((entry) => [entry.action, entry]));
    expect(byAction["iam:CreateUser"]?.accessLevel).toBe("PermissionsManagement");
    expect(byAction["studio:ListProjects"]?.accessLevel).toBe("List");
    expect(byAction["secrets:DeleteKey"]?.destructive).toBe(true);
    expect(byAction["ops:Status"]?.resourceTypes).toEqual(["program"]);
    expect(undeclaredResources).toEqual(["iam:CreateUser", "secrets:DeleteKey", "studio:ListProjects"]);
    expect(catalog.map((entry) => entry.action)).toEqual([...catalog.map((entry) => entry.action)].sort());
  });

  it("merges agreeing endpoints into one entry listing every source", () => {
    const result = generateIamActionCatalog([reg("runtime", "snapshot"), reg("docs", "snapshot")]);
    expect(result.catalog).toHaveLength(1);
    expect(result.catalog[0]?.sources).toEqual([
      { kind: "endpoint", programId: "docs", endpoint: "snapshot" },
      { kind: "endpoint", programId: "runtime", endpoint: "snapshot" }
    ]);
    expect(result.sharedActions).toEqual([{ action: "ops:Snapshot", sources: ["docs", "runtime"] }]);
  });

  it("refuses an action declared by more than 16 registrations with a typed error", () => {
    const many = Array.from({ length: 17 }, () => reg("runtime", "snapshot"));
    expect(() => generateIamActionCatalog(many)).toThrow(IamCatalogSourceLimitError);
  });

  it("lists a registered app route's action as its own entry with a route source, in action order", () => {
    const route = { action: "iam:StartCheckout", method: "POST" as const, path: "/api/platform/v1/commerce/checkout", accessLevel: "Write" as const, destructive: false, description: "Starts a checkout." };
    const { catalog } = generateIamActionCatalog([reg("identity-access", "update-user", "authoring", "identity.manage"), reg("runtime", "status")], [route]);
    expect(catalog.map((entry) => entry.action)).toEqual(["iam:StartCheckout", "iam:UpdateUser", "ops:Status"]);
    expect(catalog[0]).toEqual({ action: "iam:StartCheckout", accessLevel: "Write", resourceTypes: ["*"], sources: [{ kind: "route", method: "POST", path: "/api/platform/v1/commerce/checkout" }], destructive: false, description: "Starts a checkout." });
    expect(() => generateIamActionCatalog([reg("identity-access", "start-checkout")], [route])).toThrow(/already declared/u);
  });

  it("names a route's variant in its source, so actions sharing one method and path stay told apart", () => {
    const shared = { method: "GET" as const, path: "/api/fluxnode/v1/[...path]", accessLevel: "Read" as const, destructive: false, permission: "programs.read" as const };
    const { catalog } = generateIamActionCatalog([], [
      { ...shared, action: "studio:GetFluxNodeRun", variant: "run", description: "Reads a run." },
      { ...shared, action: "studio:FollowFluxNodeRun", variant: "runEvents", description: "Follows a run." }
    ]);
    expect(catalog.map((entry) => [entry.action, entry.sources])).toEqual([
      ["studio:FollowFluxNodeRun", [{ kind: "route", method: "GET", path: "/api/fluxnode/v1/[...path]", variant: "runEvents" }]],
      ["studio:GetFluxNodeRun", [{ kind: "route", method: "GET", path: "/api/fluxnode/v1/[...path]", variant: "run" }]]
    ]);
  });

  it("lists a registered app route by the permission it names, and a route that names none under no permission", () => {
    const routes = [
      { action: "studio:GetFluxNodeRun", method: "GET" as const, path: "/api/fluxnode/v1/[...path]", variant: "run", permission: "programs.read" as const, accessLevel: "Read" as const, destructive: false, description: "Reads a run." },
      { action: "studio:StopFluxNodeRun", method: "POST" as const, path: "/api/fluxnode/v1/[...path]", variant: "runStop", permission: "runtime.control" as const, accessLevel: "Write" as const, destructive: false, description: "Stops a run." },
      { action: "iam:GetBillingStatus", method: "GET" as const, path: "/api/platform/v1/commerce/checkout", accessLevel: "Read" as const, destructive: false, description: "Reads billing." }
    ];
    expect(iamActionsWithPermission([reg("runtime", "b")], "programs.read", routes)).toEqual(["ops:B", "studio:GetFluxNodeRun"]);
    expect(iamActionsWithPermission([], "runtime.control", routes)).toEqual(["studio:StopFluxNodeRun"]);
  });

  it("throws when a shared action disagrees", () => {
    expect(() => generateIamActionCatalog([reg("runtime", "snapshot"), reg("docs", "snapshot", "destructive")])).toThrow(/disagree/u);
  });

  it("throws for an unknown program and for an unmapped classification", () => {
    expect(() => iamProgramService("mystery")).toThrow(/no IAM service/u);
    expect(() => generateIamActionCatalog([reg("runtime", "x", "weird")])).toThrow(/no default access level/u);
  });

  it("lists actions by permission and destructive classification", () => {
    const endpoints = [reg("runtime", "b"), reg("runtime", "a"), reg("runtime", "c", "destructive-ungated", "runtime.control")];
    expect(iamActionsWithPermission(endpoints, "programs.read")).toEqual(["ops:A", "ops:B"]);
    expect(iamDestructiveActions(endpoints)).toEqual(["ops:C"]);
    expect(renderIamActionCatalogModule(generateIamActionCatalog(endpoints).catalog)).toContain("IAM_ACTION_CATALOG");
  });
});

describe("declared actions", () => {
  const declared = [{ action: "environments:View", accessLevel: "Read" as const, destructive: false, permission: "programs.read" as const, description: "Watches a cloud browser." }];
  const route = { action: "environments:View", method: "GET" as const, path: "/api/platform/v1/environments/[environmentId]/viewer", accessLevel: "Read" as const, destructive: false, description: "Route text." };

  it("lists a declared action with a declared source, and counts its permission", () => {
    const { catalog } = generateIamActionCatalog([], [], declared);
    expect(catalog).toEqual([{ action: "environments:View", accessLevel: "Read", resourceTypes: ["*"], sources: [{ kind: "declared" }], destructive: false, description: "Watches a cloud browser." }]);
    expect(iamActionsWithPermission([], "programs.read", [], declared)).toEqual(["environments:View"]);
  });

  it("merges a later route of the same action into the declared entry when level and destructive agree", () => {
    const { catalog } = generateIamActionCatalog([], [route], declared);
    expect(catalog).toHaveLength(1);
    expect(catalog[0]?.sources).toEqual([{ kind: "declared" }, { kind: "route", method: "GET", path: "/api/platform/v1/environments/[environmentId]/viewer" }]);
    expect(catalog[0]?.description).toBe("Watches a cloud browser.");
  });

  it("throws when the route disagrees, or when an endpoint, a route or another declaration already names the action", () => {
    expect(() => generateIamActionCatalog([], [{ ...route, accessLevel: "Write" }], declared)).toThrow(/disagrees/u);
    expect(() => generateIamActionCatalog([], [{ ...route, destructive: true }], declared)).toThrow(/disagrees/u);
    expect(() => generateIamActionCatalog([], [], [...declared, ...declared])).toThrow(/already declared/u);
    expect(() => generateIamActionCatalog([], [route, route])).toThrow(/already declared/u);
    expect(() => generateIamActionCatalog([reg("identity-access", "start-checkout")], [], [{ ...declared[0]!, action: "iam:StartCheckout" }])).toThrow(/already declared/u);
  });
});
