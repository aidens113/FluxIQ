// The offline-settings layers a FluxNode run brings (t1114 I-7, I-10): the client's settings
// (`context.clientSettings`), the spec's options and the run's own options. Each layer is only its two
// settings; one that says neither is left out, so the layers below it decide.

import type { FluxNodeOptions, FluxNodeRunContext as FluxNodeRunRequestContext } from "@fluxiq/contracts/fluxnode";
import type { AutomationStudioOfflineSettingValues } from "../../offline-settings/index.ts";

type CallerLayers = { client?: AutomationStudioOfflineSettingValues; fluxnode?: AutomationStudioOfflineSettingValues; run?: AutomationStudioOfflineSettingValues };

export function fluxNodeOfflineSettingsLayers(input: { context: FluxNodeRunRequestContext | undefined; spec: FluxNodeOptions | undefined; run: FluxNodeOptions | undefined }): CallerLayers {
  const client = only(input.context?.clientSettings);
  const fluxnode = only(input.spec);
  const run = only(input.run);
  return { ...(client ? { client } : {}), ...(fluxnode ? { fluxnode } : {}), ...(run ? { run } : {}) };
}

function only(given: { recordings?: boolean | undefined; offlineEngine?: boolean | undefined } | undefined): AutomationStudioOfflineSettingValues | undefined {
  if (!given || (given.recordings === undefined && given.offlineEngine === undefined)) return undefined;
  return { ...(given.recordings === undefined ? {} : { recordings: given.recordings }), ...(given.offlineEngine === undefined ? {} : { offlineEngine: given.offlineEngine }) };
}
