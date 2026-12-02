// The environment a FluxNode runs in (t1114 I-2, I-3, I-4): the process's runtime-bundle registry, read through
// `forRuntime(spec.runtime)`. Core never makes a second registry here; it is handed the process's one.
//
// - **No registry handed in**, or the registry answering its fallback for a runtime that names none (nothing is
//   registered for it): the run goes on in the service's bound environment, as before, and no view is passed.
// - **A view registered for the runtime**, or a fallback that names this runtime: that view, passed to the engine
//   as the call's `runtime` (`../../runtime-selection/`) on every call, a resume's included, since an attempt
//   never keeps the live object.
// - **Nothing serves the runtime**: refused as `invalid_request` before anything starts.

import type { AutomationStudioRuntimeBundles, AutomationStudioRuntimeView } from "../../../../../runtime/automation-runtimes/index.ts";

/** The registry as a FluxNode reads it: the environment a runtime names, and, where given, the one serving a domain (a Flow run by its id names its runtime by its project's domain, `../by-flow/`). */
export type FluxNodeRuntimes = Pick<AutomationStudioRuntimeBundles, "forRuntime"> & Partial<Pick<AutomationStudioRuntimeBundles, "forDomain">>;

/**
 * The view a FluxNode of `runtime` runs in: `{}` for the bound environment, `{ view }` to pass, or `{ unserved }`.
 * `selected` is what the registry answered, the fallback included, for the environment's own checks.
 */
export function fluxNodeRuntimeView(runtimes: FluxNodeRuntimes | undefined, runtime: string): { view?: AutomationStudioRuntimeView | undefined; selected?: AutomationStudioRuntimeView | undefined } | { unserved: string } {
  if (!runtimes) return {};
  const view = runtimes.forRuntime(runtime);
  if (!view) return { unserved: `No environment here serves the runtime "${runtime}".` };
  return view.runtime === undefined ? { selected: view } : { view, selected: view };
}
