// The layers a caller brings with one attempt (t1114, I-7): the client's settings (the SDK connect
// options' `settings`, sent on each run as `context.clientSettings`), the FluxNode spec's options and
// the run's options. The FluxNode service sets them around the generate call it makes, as a run's
// overrides frame is set (`runtime/run-overrides/`); a chat attempt sets none. Read where the
// attempt's settings are resolved (`./for-project.ts`).

import { AsyncLocalStorage } from "node:async_hooks";
import type { AutomationStudioOfflineSettingsLayers } from "./layers.ts";

type CallerLayers = Pick<AutomationStudioOfflineSettingsLayers, "client" | "fluxnode" | "run">;

const FRAME = new AsyncLocalStorage<CallerLayers>();

export const AutomationStudioOfflineSettingsCallerLayers = Object.freeze({
  /** Runs `work` with these layers; an inner frame replaces an outer one for its own work. */
  within<T>(layers: CallerLayers, work: () => Promise<T>): Promise<T> {
    return FRAME.run(layers, work);
  },
  /** The calling context's layers, or none. */
  current(): CallerLayers {
    return FRAME.getStore() ?? {};
  }
});
