import { checkEnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { describe, expect, it } from "vitest";
import {
  AUTH_PORTAL_RAW_SECRET_SEED,
  AUTH_PORTAL_VALID_PASSCODE,
  SHARED_BENCHMARK_ENVIRONMENT,
  SyntheticWorld,
  createAuthDetourPortalBenchmark,
  createCatalogStoreABenchmark,
  createCatalogStoreBBenchmark,
  createFormSubmissionBenchmark,
  createPaginatedDirectoryBenchmark,
  validateSyntheticWorldViews,
  type SyntheticBenchmarkScenario,
  type SharedBenchmarkActions
} from "../index.ts";

function buildAllScenarios(): readonly SyntheticBenchmarkScenario<SharedBenchmarkActions>[] {
  return [
    createCatalogStoreABenchmark(),
    createCatalogStoreBBenchmark(),
    createAuthDetourPortalBenchmark(),
    createFormSubmissionBenchmark(),
    createPaginatedDirectoryBenchmark()
  ];
}

describe("synthetic connections benchmarks", () => {
  it("compiles the shared environment and all 5 scenario environments via defineEnvironment", () => {
    expect(SHARED_BENCHMARK_ENVIRONMENT.id).toBe("synthetic-benchmark");
    expect(SHARED_BENCHMARK_ENVIRONMENT.attributes.internalTag?.showToModel).toBe(false);
    expect(SHARED_BENCHMARK_ENVIRONMENT.actions.read_list.returns).toBe("data");
    expect(SHARED_BENCHMARK_ENVIRONMENT.actions.commit_order.lasting).toBe("money");

    const scenarios = buildAllScenarios();
    expect(scenarios).toHaveLength(5);

    const uniqueEnvIds = new Set(scenarios.map((scenario) => scenario.environment.id));
    expect(uniqueEnvIds.size).toBe(5);

    for (const scenario of scenarios) {
      expect(Object.keys(scenario.environment.attributes)).toEqual([
        "role",
        "label",
        "status",
        "price",
        "value",
        "disabled",
        "category",
        "internalTag"
      ]);
      expect(Object.keys(scenario.environment.actions)).toEqual([
        "activate",
        "enter_text",
        "read_list",
        "commit_order"
      ]);
      expect(scenario.environment.attributes.internalTag?.showToModel).toBe(false);
      expect(scenario.environment.actions.read_list.returns).toBe("data");
      expect(scenario.environment.actions.commit_order.lasting).toBe("money");
    }
  });

  it("validates every screen of all 5 scenarios with zero checkEnvironmentView issues after secret stripping", () => {
    for (const scenario of buildAllScenarios()) {
      const report = validateSyntheticWorldViews(scenario.environment, scenario.worldSpec);
      for (const [screenId, issues] of Object.entries(report)) {
        expect(issues, `${scenario.id} -> ${screenId}`).toEqual([]);
      }
      const world = new SyntheticWorld(scenario.environment, scenario.worldSpec);
      expect(checkEnvironmentView(scenario.environment, world.currentView())).toEqual({ ok: true });
    }
  });

  it("strips secret credential values on auth-detour-portal before exposing any view", () => {
    const scenario = createAuthDetourPortalBenchmark();
    const rawAuthScreen = scenario.worldSpec.screens.auth_verification!;
    const rawCheck = checkEnvironmentView(scenario.environment, rawAuthScreen);
    expect(rawCheck.ok).toBe(false);
    if (!rawCheck.ok) {
      expect(rawCheck.issues.some((issue) => issue.code === "environment.secret_value_sent")).toBe(true);
    }

    const world = new SyntheticWorld(scenario.environment, scenario.worldSpec);
    const detour = world.execute("activate", { target: "p-restricted-ledger" });
    expect(detour.ok).toBe(true);
    expect(world.currentScreen()).toBe("auth_verification");
    expect(JSON.stringify(detour.view)).not.toContain(AUTH_PORTAL_RAW_SECRET_SEED);

    const passcodeNode = detour.view?.nodes.find((node) => node.ref === "p-passcode-field");
    expect(passcodeNode?.secret).toEqual(["value"]);
    expect(Object.hasOwn(passcodeNode?.attributes ?? {}, "value")).toBe(false);

    const entered = world.execute("enter_text", {
      target: "p-passcode-field",
      text: AUTH_PORTAL_VALID_PASSCODE
    });
    expect(entered.ok).toBe(true);
    expect(JSON.stringify(entered.view)).not.toContain(AUTH_PORTAL_VALID_PASSCODE);
    expect(checkEnvironmentView(scenario.environment, entered.view!)).toEqual({ ok: true });

    const wrongWorld = new SyntheticWorld(scenario.environment, scenario.worldSpec);
    wrongWorld.execute("activate", { target: "p-restricted-ledger" });
    wrongWorld.execute("enter_text", { target: "p-passcode-field", text: "WRONG-000" });
    const rejected = wrongWorld.execute("activate", { target: "p-verify-control" });
    expect(rejected.ok).toBe(true);
    expect(wrongWorld.currentScreen()).toBe("auth_verification");
    expect(JSON.stringify(rejected.view)).not.toContain("WRONG-000");
    expect(rejected.view?.nodes.find((node) => node.ref === "p-auth-banner")?.attributes.status).toBe("auth_failed");
  });

  it("refuses undeclared actions, invalid params, unknown refs, unoffered actions, disabled items, and lasting policy blocks", () => {
    const scenario = createCatalogStoreABenchmark();
    const world = new SyntheticWorld(scenario.environment, scenario.worldSpec);

    const undeclared = world.execute("nonexistent_action", { target: "a-item-kettle" });
    expect(undeclared.ok).toBe(false);
    expect(undeclared.error).toContain("Undeclared action");

    const badParams = world.execute("enter_text", { target: "a-item-kettle" });
    expect(badParams.ok).toBe(false);
    expect(badParams.error).toContain("Invalid parameters");

    const unknownRef = world.execute("activate", { target: "missing-ref" });
    expect(unknownRef.ok).toBe(false);
    expect(unknownRef.error).toContain("Unknown target ref");

    const unoffered = world.execute("commit_order", { target: "a-item-kettle" });
    expect(unoffered.ok).toBe(false);
    expect(unoffered.error).toContain("not offered");

    const disabledItem = world.execute("activate", { target: "a-item-grinder" });
    expect(disabledItem.ok).toBe(false);
    expect(disabledItem.error).toContain("disabled");

    expect(world.history()).toHaveLength(5);
    expect(world.history().every((entry) => entry.ok === false)).toBe(true);

    const guardedWorld = new SyntheticWorld(scenario.environment, scenario.worldSpec, { refuseLasting: true });
    expect(guardedWorld.execute("activate", { target: "a-item-kettle" }).ok).toBe(true);
    expect(guardedWorld.execute("activate", { target: "a-add-kettle" }).ok).toBe(true);
    const refusedCommit = guardedWorld.execute("commit_order", { target: "a-commit-order" });
    expect(refusedCommit.ok).toBe(false);
    expect(refusedCommit.lasting).toBe("money");
    expect(refusedCommit.error).toContain("refused");
  });

  it("rejects malformed screens with duplicate refs or undeclared node actions on construction", () => {
    const scenario = createCatalogStoreABenchmark();
    expect(
      () =>
        new SyntheticWorld(scenario.environment, {
          start: "bad_screen",
          screens: {
            bad_screen: {
              settled: true,
              nodes: [
                { ref: "dup", attributes: { role: "control", label: "One" }, actions: ["activate"] },
                { ref: "dup", attributes: { role: "control", label: "Two" }, actions: ["unknown_act"] }
              ]
            }
          },
          transitions: []
        })
    ).toThrow(/environment\.duplicate_ref/);
  });

  it("executes all 5 golden scripted action paths deterministically end-to-end", () => {
    for (const scenario of buildAllScenarios()) {
      const firstRun = new SyntheticWorld(scenario.environment, scenario.worldSpec);
      const firstResults = firstRun.runScript(scenario.goldenPath);

      expect(firstResults).toHaveLength(scenario.goldenPath.length);
      expect(firstResults.every((step) => step.ok), `${scenario.id} golden path`).toBe(true);
      expect(firstRun.currentScreen()).toBe(scenario.expectedFinalScreen);
      expect(firstRun.history()).toHaveLength(scenario.goldenPath.length);

      const secondRun = new SyntheticWorld(scenario.environment, scenario.worldSpec);
      const secondResults = secondRun.runScript(scenario.goldenPath);
      expect(secondResults).toEqual(firstResults);
      expect(secondRun.history()).toEqual(firstRun.history());
      expect(secondRun.currentView()).toEqual(firstRun.currentView());
    }
  });

  it("verifies scenario-specific behaviors across storefront B, form validation, and paginated directory data", () => {
    // Store B: out-of-stock item refused, golden commit flags lasting: "money"
    const storeB = createCatalogStoreBBenchmark();
    const worldB = new SyntheticWorld(storeB.environment, storeB.worldSpec);
    expect(worldB.execute("activate", { target: "b-order-lantern" }).ok).toBe(false);
    const storeBResults = worldB.runScript(storeB.goldenPath);
    expect(storeBResults.at(-1)?.ok).toBe(true);
    expect(storeBResults.at(-1)?.lasting).toBe("money");
    expect(worldB.currentScreen()).toBe("purchase_complete");

    // Form submission: blank required field triggers validation error screen, then recovery confirms
    const form = createFormSubmissionBenchmark();
    const formWorld = new SyntheticWorld(form.environment, form.worldSpec);
    const formResults = formWorld.runScript(form.goldenPath);
    expect(formResults[1]?.view?.context?.screen).toBe("intake_form_error");
    expect(
      formResults[1]?.view?.nodes.find((node) => node.ref === "f-error-banner")?.attributes.label
    ).toContain("Department Code");
    expect(formWorld.currentScreen()).toBe("submission_confirmed");
    expect(
      formWorld.currentView().nodes.find((node) => node.ref === "f-confirm-summary")?.attributes.label
    ).toContain("Jordan Vance (OPS-42)");

    // Directory: returns structured data rows across both slices and persists triage status
    const directory = createPaginatedDirectoryBenchmark();
    const dirWorld = new SyntheticWorld(directory.environment, directory.worldSpec);
    const dirResults = dirWorld.runScript(directory.goldenPath);

    const slice1Data = dirResults[0]?.data as { rows: Array<{ id: string }>; coverage: { more: boolean } };
    const slice2Data = dirResults[2]?.data as { rows: Array<{ id: string }>; coverage: { more: boolean } };
    expect(slice1Data.rows.map((row) => row.id)).toEqual(["INC-101", "INC-102"]);
    expect(slice1Data.coverage.more).toBe(true);
    expect(slice2Data.rows.map((row) => row.id)).toEqual(["INC-103", "INC-104"]);
    expect(slice2Data.coverage.more).toBe(false);
    expect(dirWorld.currentScreen()).toBe("triage_confirmed");

    // Returning to slice 2 reflects the triaged record status in subsequent read_list data
    expect(dirWorld.execute("activate", { target: "d-confirmed-return" }).ok).toBe(true);
    expect(dirWorld.currentScreen()).toBe("directory_slice_2");
    const refreshed = dirWorld.execute("read_list", { target: "d-list-2" });
    expect(refreshed.ok).toBe(true);
    const refreshedRows = (refreshed.data as { rows: Array<{ id: string; status: string }> }).rows;
    expect(refreshedRows.find((row) => row.id === "INC-103")?.status).toBe("triaged");
  });
});
