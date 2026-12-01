// The host's binding of the environment scope port (t1114 I-10, T1): the environment each runtime names, read from
// the process's own registrations, and t1113's `environmentScopeAllows` as the scope judgement. It adds no rule of its
// own; every refusal comes from `fluxNodeEnvironmentScopeProblem`, which fails closed.

import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { FluxNodeScope } from "@fluxiq/contracts/fluxnode";
import type { FluxNodeEnvironment, FluxNodeEnvironmentScope } from "./environment-scope.ts";

/** What the host knows of its registered environments. */
export type FluxNodeEnvironmentSource<E extends FluxNodeEnvironment = FluxNodeEnvironment> = {
  /** The environment serving this FluxNode runtime, or undefined where none is registered. */
  environmentOf(runtime: string): E | undefined;
  /** The environment's newest view, where one is held; a FluxNode that has not started has none, and is judged on an empty settled view. */
  viewOf?(runtime: string): EnvironmentView | undefined;
  /** Whether a registered environment serves this runtime. False for the process's fallback domain, which registered no environment definition and so has no scope rules to apply. Omitted, every runtime is governed. */
  governs?(runtime: string | undefined): boolean;
};

/** The scope port over the host's environments, with `allows` being `environmentScopeAllows`. */
export function fluxNodeEnvironmentScopeOf<E extends FluxNodeEnvironment>(
  source: FluxNodeEnvironmentSource<E>,
  allows: (environment: E, view: EnvironmentView, scope: FluxNodeScope) => boolean
): FluxNodeEnvironmentScope {
  return {
    ...(source.governs ? { governs: (view) => source.governs!(view.runtime) } : {}),
    environmentOf: (view) => (view.runtime === undefined ? undefined : source.environmentOf(view.runtime)),
    allows: (environment, view, scope) => {
      const runtime = view.runtime;
      const held = runtime === undefined ? undefined : source.viewOf?.(runtime);
      return allows(environment as E, held ?? { nodes: [], settled: true }, scope);
    }
  };
}
