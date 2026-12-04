import type { Environment, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { environmentRouteState, signEnvironmentRouteEffect } from "../../../host-runtime/index.ts";

/**
 * Whether two views stand in different places: by the environment's own
 * `trace.place` where it declares one, else by the shape of what the view says
 * of itself (`context`), as a step's recorded effect tells a move.
 */
export function environmentMovedView(environment: Environment, before: EnvironmentView, after: EnvironmentView): boolean {
  const place = environment.trace?.place;
  if (place !== undefined) return place(before) !== place(after);
  return signEnvironmentRouteEffect(environmentRouteState(environment, before), environmentRouteState(environment, after)).moved !== undefined;
}
