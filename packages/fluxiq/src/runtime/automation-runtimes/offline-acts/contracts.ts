import type { ClientGatewayService, ClientGatewayTraceStore } from "../../../client-gateway/index.ts";
import type { FluxIQRuntimeAdapter } from "../../contracts.ts";

/**
 * Where one run of the offline engine acts: the gateway made for that run alone, whose one session
 * is a recording standing in for the client, and the recording's trace.
 */
export type AutomationStudioOfflineEngineActsPlace = {
  gateway: ClientGatewayService;
  source: { store: ClientGatewayTraceStore; traceId: string };
};

/** What a domain's acts run through inside one engine run: the runtime adapter the run dispatches to, and its end. */
export type AutomationStudioOfflineEngineActsBound = {
  adapter: FluxIQRuntimeAdapter;
  close(): void;
  /**
   * Set once the acts found the recording holds nothing for them to begin in (an older recording
   * with no starting screen): the domain's plain words for it. The engine then reports the
   * recording as not covered, never as a failure of the Flow. `undefined` otherwise.
   */
  notCoveredWhy?(): string | undefined;
};

/**
 * How a domain whose acts Core itself sends to its client (rather than the client's own runtime
 * transport) runs them inside the offline engine: on the engine's own gateway, from what the
 * recording holds. A domain whose acts go through the runtime transport needs none.
 */
export type AutomationStudioOfflineEngineActs = (place: AutomationStudioOfflineEngineActsPlace) => AutomationStudioOfflineEngineActsBound;
