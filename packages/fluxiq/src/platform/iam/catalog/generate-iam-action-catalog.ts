import { iamActionCatalogSchema, iamActionName, type IamActionCatalogEntry } from "@fluxiq/contracts/iam";
import { iamEndpointAccessLevel } from "./endpoint-access-level.ts";
import type { IamCatalogGeneration } from "./catalog-generation.ts";
import type { IamDeclaredAction } from "./declared-action.ts";
import type { IamEndpointRegistration } from "./endpoint-registration.ts";
import type { IamRouteRegistration } from "./route-registration.ts";
import { IamCatalogSourceLimitError } from "./catalog-source-limit-error.ts";
import { iamProgramService } from "./program-service.ts";

const MAX_SOURCES = 16;
const DESTRUCTIVE_CLASSIFICATIONS: ReadonlySet<string> = new Set(["destructive", "program-gated"]);

function compare(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

/**
 * Generates the IAM action catalog from the program API registrations and the
 * registered app routes (`IAM_APP_ROUTE_ACTIONS`), and the declared actions
 * (`IAM_DECLARED_ACTIONS`, named before any route serves them). Several
 * endpoints with the same action merge into one entry listing every registration as a source
 * (ordered by programId, then endpoint) when their access level and
 * destructive flag agree, otherwise it throws. An app route's action is its
 * own entry with a `route` source, naming its variant when it has one; one an
 * endpoint already declares throws. A declared action is an entry with a
 * `declared` source; an app route for the same action merges its `route`
 * source into that entry when its access level and destructive flag agree,
 * otherwise it throws, as does a declared action an endpoint or another
 * declaration already names. The result is validated with
 * `iamActionCatalogSchema`.
 */
export function generateIamActionCatalog(
  endpoints: readonly IamEndpointRegistration[],
  routes: readonly IamRouteRegistration[] = [],
  declared: readonly IamDeclaredAction[] = []
): IamCatalogGeneration {
  const groups = new Map<string, IamEndpointRegistration[]>();
  for (const registration of endpoints) {
    const action = iamActionName(iamProgramService(registration.programId), registration.endpoint);
    const group = groups.get(action) ?? [];
    group.push(registration);
    groups.set(action, group);
  }
  const catalog: IamActionCatalogEntry[] = [];
  const sharedActions: IamCatalogGeneration["sharedActions"] = [];
  const undeclaredResources: string[] = [];
  for (const [action, group] of [...groups.entries()].sort(([a], [b]) => compare(a, b))) {
    const sorted = [...group].sort((a, b) => compare(a.programId, b.programId) || compare(a.endpoint, b.endpoint));
    if (sorted.length > MAX_SOURCES) throw new IamCatalogSourceLimitError(action, sorted.length, MAX_SOURCES);
    const first = sorted[0];
    if (first === undefined) continue;
    const levels = new Set(sorted.map((item) => iamEndpointAccessLevel(action, item.endpoint, item.classification)));
    const flags = new Set(sorted.map((item) => DESTRUCTIVE_CLASSIFICATIONS.has(item.classification)));
    if (levels.size > 1 || flags.size > 1) {
      const detail = sorted.map((item) => `${item.programId}(${item.classification})`).join(", ");
      throw new Error(`Action ${action} is shared by endpoints that disagree on access level or destructive: ${detail}`);
    }
    const accessLevel = iamEndpointAccessLevel(action, first.endpoint, first.classification);
    const isOps = action.startsWith("ops:");
    if (!isOps) undeclaredResources.push(action);
    if (sorted.length > 1) sharedActions.push({ action, sources: sorted.map((item) => item.programId) });
    const others = sorted.length > 1 ? ` and ${sorted.length - 1} other program${sorted.length > 2 ? "s" : ""}` : "";
    catalog.push({
      action,
      accessLevel,
      resourceTypes: isOps ? ["program"] : ["*"],
      sources: sorted.map((item) => ({ kind: "endpoint" as const, programId: item.programId, endpoint: item.endpoint })),
      destructive: DESTRUCTIVE_CLASSIFICATIONS.has(first.classification),
      description: `Calls the ${first.endpoint} endpoint of the ${first.programId} program${others} (${accessLevel} access).`
    });
  }
  for (const item of declared) {
    if (catalog.some((entry) => entry.action === item.action)) throw new Error(`Declared action ${item.action} is already declared`);
    catalog.push({
      action: item.action,
      accessLevel: item.accessLevel,
      resourceTypes: [...(item.resourceTypes ?? ["*"])],
      sources: [{ kind: "declared" }],
      destructive: item.destructive,
      description: item.description
    });
  }
  for (const route of routes) {
    const existing = catalog.find((entry) => entry.action === route.action);
    if (existing !== undefined) {
      if (!existing.sources.some((source) => source.kind === "declared")) throw new Error(`Action ${route.action} of app route ${route.method} ${route.path} is already declared`);
      if (existing.accessLevel !== route.accessLevel || existing.destructive !== route.destructive) {
        throw new Error(`Action ${route.action} of app route ${route.method} ${route.path} disagrees with its declaration on access level or destructive`);
      }
      existing.sources.push({ kind: "route", method: route.method, path: route.path, ...(route.variant === undefined ? {} : { variant: route.variant }) });
      continue;
    }
    catalog.push({
      action: route.action,
      accessLevel: route.accessLevel,
      resourceTypes: ["*"],
      sources: [{ kind: "route", method: route.method, path: route.path, ...(route.variant === undefined ? {} : { variant: route.variant }) }],
      destructive: route.destructive,
      description: route.description
    });
  }
  catalog.sort((a, b) => compare(a.action, b.action));
  const parsed = iamActionCatalogSchema.safeParse(catalog);
  if (!parsed.success) throw new Error(`Generated IAM action catalog is invalid: ${parsed.error.message}`);
  return { catalog: parsed.data, sharedActions, undeclaredResources };
}
