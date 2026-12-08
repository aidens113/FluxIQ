import { readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createGlobalProgramRuntime } from "../../../../programs/_shared/runtime.ts";
import {
  IAM_APP_ROUTE_ACTIONS,
  IAM_DECLARED_ACTIONS,
  generateIamActionCatalog,
  iamActionsWithPermission,
  iamDestructiveActions,
  renderDestructiveActionsModule,
  renderIamActionCatalogModule,
  renderReadOnlyActionsModule
} from "../index.ts";
import { withLfLineEndings } from "./generated-text.ts";

const REGENERATE = "set FLUXIQ_REGENERATE_IAM_CATALOG=1 and run `pnpm exec vitest run src/platform/iam/catalog` in packages/fluxiq to regenerate";
const readOnlyPath = new URL("../generated/read-only-actions.generated.ts", import.meta.url);
const catalogPath = new URL("../../../../../../contracts/src/iam/actions.generated.ts", import.meta.url);
const destructivePath = new URL("../generated/destructive-actions.generated.ts", import.meta.url);

describe("live program registry", () => {
  const endpoints = createGlobalProgramRuntime().api.endpoints();
  const generation = generateIamActionCatalog(endpoints, IAM_APP_ROUTE_ACTIONS, IAM_DECLARED_ACTIONS);
  // The read-only policy's list: every program endpoint, registered app route and declared action that needs `programs.read`.
  const readOnlyActions = iamActionsWithPermission(endpoints, "programs.read", IAM_APP_ROUTE_ACTIONS, IAM_DECLARED_ACTIONS);
  const destructiveActions = iamDestructiveActions(endpoints);
  const catalogModule = renderIamActionCatalogModule(generation.catalog);
  const readOnly = renderReadOnlyActionsModule(readOnlyActions);
  const destructive = renderDestructiveActionsModule(destructiveActions);

  it("generates a valid catalog covering every registration", () => {
    const counts: Record<string, number> = {};
    for (const entry of generation.catalog) {
      const key = `${entry.action.split(":")[0]}/${entry.accessLevel}`;
      counts[key] = (counts[key] ?? 0) + 1;
    }
    const report = { registrations: endpoints.length, actions: generation.catalog.length, shared: generation.sharedActions, undeclared: generation.undeclaredResources.length, readOnly: readOnlyActions.length, destructive: destructiveActions.length, counts };
    console.info(JSON.stringify(report));
    const merged = generation.sharedActions.reduce((sum, item) => sum + item.sources.length - 1, 0);
    const declaredWithRoute = IAM_DECLARED_ACTIONS.filter((item) => IAM_APP_ROUTE_ACTIONS.some((route) => route.action === item.action)).length;
    expect(generation.catalog.length + merged + declaredWithRoute).toBe(endpoints.length + IAM_APP_ROUTE_ACTIONS.length + IAM_DECLARED_ACTIONS.length);
  });

  it("keeps the generated action lists current", () => {
    if (process.env.FLUXIQ_REGENERATE_IAM_CATALOG === "1") {
      writeFileSync(readOnlyPath, readOnly);
      writeFileSync(destructivePath, destructive);
      writeFileSync(catalogPath, catalogModule);
    }
    expect(withLfLineEndings(readFileSync(readOnlyPath, "utf8")), `read-only-actions.generated.ts drifted: ${REGENERATE}`).toBe(withLfLineEndings(readOnly));
    expect(withLfLineEndings(readFileSync(destructivePath, "utf8")), `destructive-actions.generated.ts drifted: ${REGENERATE}`).toBe(withLfLineEndings(destructive));
  });

  it("keeps the generated action catalog in the contracts package current", () => {
    expect(withLfLineEndings(readFileSync(catalogPath, "utf8")), `actions.generated.ts drifted: ${REGENERATE}`).toBe(withLfLineEndings(catalogModule));
  });
});
