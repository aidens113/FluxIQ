// Whether the environment a FluxNode runs in lets its scope and start run there (t1114 I-10, T1; t1113's
// `framework/environments/scope/`): checked at admission, after the runtime is selected. Both checks fail
// closed with a plain cause: an environment that is not known, a start it says no to, a start check or scope
// judgement that throws, and a scope it does not allow are each refused before anything starts.
//
// t1113 is merged; its module is still reached through a port the host binds (`fluxNodeEnvironmentScopeOf`, beside
// this file), so the service imports no environment code: `environmentOf` finds the view's environment, `allows` is
// `environmentScopeAllows(environment, view, scope)`, and the environment's own `scope.start` is called here. With no
// port bound, nothing is checked, as before.

import type { FluxNodeScope, FluxNodeSpec } from "@fluxiq/contracts/fluxnode";
import type { AutomationStudioRuntimeView } from "../../../../../runtime/automation-runtimes/index.ts";

/** An environment as far as its scope rules go (t1113 `Environment.scope`). */
export type FluxNodeEnvironment = {
  readonly scope?: {
    /** Validates a FluxNode's start: true, or why not. */
    start?: (start: string) => true | string;
  } | undefined;
};

/** What the host binds from t1113: the view's environment, and `environmentScopeAllows`. */
export type FluxNodeEnvironmentScope = {
  /** False where no registered environment serves the view (the fallback domain): there are no scope rules to apply, so it is not refused. Omitted, every view is governed. */
  governs?(view: AutomationStudioRuntimeView): boolean;
  environmentOf(view: AutomationStudioRuntimeView): FluxNodeEnvironment | undefined;
  allows(environment: FluxNodeEnvironment, view: AutomationStudioRuntimeView, scope: FluxNodeScope): boolean;
};

/** Why the environment refuses this FluxNode here, or nothing when it may run. */
export function fluxNodeEnvironmentScopeProblem(port: FluxNodeEnvironmentScope | undefined, view: AutomationStudioRuntimeView | undefined, spec: Pick<FluxNodeSpec, "runtime" | "start" | "scope">): string | undefined {
  if (!port || !view) return undefined;
  // Explicit, not an accident of an unbound port: the process's own domain (the registry's fallback, which
  // registered no environment definition) has no environment scope rules, so it starts as it always has. Every
  // runtime a registered environment serves is governed, and a governing check that throws is not trusted to excuse it.
  let governed = true;
  try { governed = port.governs?.(view) ?? true; } catch { governed = true; }
  if (!governed) return undefined;
  let environment: FluxNodeEnvironment | undefined;
  try { environment = port.environmentOf(view); }
  catch { return `Core could not tell which environment serves the runtime "${spec.runtime}", so this FluxNode did not start.`; }
  if (!environment) return `No environment here is known for the runtime "${spec.runtime}", so this FluxNode did not start.`;
  let start: true | string | undefined;
  try { start = environment.scope?.start?.(spec.start); }
  catch { return `The environment for "${spec.runtime}" could not check this FluxNode's start, so it did not start.`; }
  if (start !== undefined && start !== true) return start.trim() || `The environment for "${spec.runtime}" does not accept this FluxNode's start.`;
  const refused = `The environment for "${spec.runtime}" does not let this FluxNode's scope run there.`;
  try { return port.allows(environment, view, spec.scope) === true ? undefined : refused; }
  catch { return refused; }
}
