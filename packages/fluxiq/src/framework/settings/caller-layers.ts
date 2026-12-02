// The layers a caller brings with one attempt: the client's settings (the SDK connect options'
// `settings`, sent on each run as `context.clientSettings`), the FluxNode spec's options and the
// run's options. The FluxNode service sets them around the generate call it makes; a chat attempt
// sets none. Read where the attempt's settings are resolved (`./resolve-for-run.ts`). One
// AsyncLocalStorage per process, however many copies of Core load (see `./holder.ts`).

import { AsyncLocalStorage } from "node:async_hooks";
import type { SettingsLayers } from "@fluxiq/contracts/settings";

export type SettingsCallerLayers = Pick<SettingsLayers, "client" | "fluxnode" | "run">;

const FRAME = Symbol.for("fluxiq.settings.caller-layers");

const holder = globalThis as typeof globalThis & { [FRAME]?: AsyncLocalStorage<SettingsCallerLayers> };

const store: AsyncLocalStorage<SettingsCallerLayers> = holder[FRAME] ??= new AsyncLocalStorage<SettingsCallerLayers>();

export const SettingsCallerFrame = Object.freeze({
  /** Runs `work` with these layers; an inner frame replaces an outer one for its own work. */
  within<T>(layers: SettingsCallerLayers, work: () => Promise<T>): Promise<T> {
    return store.run(layers, work);
  },
  /** The calling context's layers, or none. */
  current(): SettingsCallerLayers {
    return store.getStore() ?? {};
  }
});
