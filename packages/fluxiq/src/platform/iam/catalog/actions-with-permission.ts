import { iamActionName } from "@fluxiq/contracts/iam";
import type { IamDeclaredAction } from "./declared-action.ts";
import type { IamEndpointRegistration } from "./endpoint-registration.ts";
import { iamProgramService } from "./program-service.ts";
import type { IamRouteRegistration } from "./route-registration.ts";

/** Sorted unique action names of the endpoints, the registered app routes and the declared actions that require `permission`. */
export function iamActionsWithPermission(
  endpoints: readonly IamEndpointRegistration[],
  permission: string,
  routes: readonly IamRouteRegistration[] = [],
  declared: readonly IamDeclaredAction[] = []
): string[] {
  const actions = endpoints.filter((item) => item.permission === permission).map((item) => iamActionName(iamProgramService(item.programId), item.endpoint));
  const routeActions = routes.filter((route) => route.permission === permission).map((route) => route.action);
  const declaredActions = declared.filter((item) => item.permission === permission).map((item) => item.action);
  return [...new Set([...actions, ...routeActions, ...declaredActions])].sort();
}
