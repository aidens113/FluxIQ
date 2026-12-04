// The panel's one connection to Core's FluxNode API (t1114): `@fluxiq/sdk/client` over the panel's own origin,
// authenticated by the person's panel session cookie. Every build, run, stop and take-over the panel starts goes
// through it; there is no other door. The connection is made once and made again after a failure.

import { FluxIQ } from "@fluxiq/sdk/client";

/** The calls the panel makes on a run. A test supplies a fake with these and nothing else. */
export type PanelFluxNodeClient = Pick<FluxIQ, "startFlowRun" | "startRun" | "listRuns" | "getRun" | "follow" | "stop" | "control" | "answer">;

let connected: Promise<PanelFluxNodeClient> | null = null;
let replacement: PanelFluxNodeClient | null = null;

/** The panel's client, connected on first use to this page's own origin with the panel session. */
export function panelFluxNodeClient(): Promise<PanelFluxNodeClient> {
  if (replacement) return Promise.resolve(replacement);
  connected ??= FluxIQ.connect({ url: globalThis.location.origin, credential: { kind: "panel-session" } }).catch((failure: unknown) => {
    connected = null;
    throw failure;
  });
  return connected;
}

/** Makes the panel use `client` (a fake, in a test), or the real connection again for `null`. */
export function replacePanelFluxNodeClient(client: PanelFluxNodeClient | null): void {
  replacement = client;
  connected = null;
}
