import { iamActionName } from "@fluxiq/contracts/iam";
import type { IamEndpointRegistration } from "./endpoint-registration.ts";
import { iamProgramService } from "./program-service.ts";
import type { IamRouteRegistration } from "./route-registration.ts";

/** Sorted unique action names of the endpoints, and of the registered app routes, that require `permission`. */
export function iamActionsWithPermission(endpoints: readonly IamEndpointRegistration[], permission: string, routes: readonly IamRouteRegistration[] = []): string[] {
  const actions = endpoints.filter((item) => item.permission === permission).map((item) => iamActionName(iamProgramService(item.programId), item.endpoint));
  const routeActions = routes.filter((route) => route.permission === permission).map((route) => route.action);
  return [...new Set([...actions, ...routeActions])].sort();
}
