import type { Environment, EnvironmentView } from "@fluxiq/contracts/environment-nodes";

/** Whether a view stands at a start, by the environment's own `scope.atStart`. One that cannot say (it throws) is not there. */
export function environmentStandsAtStart(environment: Environment, view: EnvironmentView, start: string): boolean {
  try {
    return environment.scope?.atStart?.(view, start) === true;
  } catch {
    return false;
  }
}
