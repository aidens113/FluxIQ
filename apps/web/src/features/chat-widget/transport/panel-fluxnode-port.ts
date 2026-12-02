// The panel chat's FluxNode run port: the chat is a client of the FluxNode wrapper, and reaches the FluxNode API
// only through `@fluxiq/sdk`'s client, connected to the panel's own origin with the signed-in panel session. There
// is no request of this panel's own to the FluxNode API anywhere in this directory.
//
// The SDK's `connect` is asynchronous (it makes no request), so the port connects on first use and keeps the
// connection. A connect that fails answers each call a failed `ChatResult` in words, and is tried again next call.

import { fluxNodeRunPortOverSdk, type FluxNodeRunEventView, type FluxNodeRunPort, type FluxNodeSdkClient } from "@fluxiq/ui-components";
import { FluxIQ } from "@fluxiq/sdk/client";

const UNREACHABLE = "FluxIQ could not be reached from here. Try again.";

/** Connects the SDK client to the panel's own origin as the signed-in person. */
export function connectPanelFluxNodeClient(origin: string = window.location.origin): Promise<FluxNodeSdkClient> {
  return FluxIQ.connect({ url: origin, credential: { kind: "panel-session" } }) as unknown as Promise<FluxNodeSdkClient>;
}

/** The run port over a client made on first use by `connect`. */
export function createPanelFluxNodePort(connect: () => Promise<FluxNodeSdkClient> = () => connectPanelFluxNodeClient()): FluxNodeRunPort {
  let connected: Promise<FluxNodeRunPort> | undefined;
  const port = (): Promise<FluxNodeRunPort> => {
    connected ??= connect().then(fluxNodeRunPortOverSdk, (error: unknown) => {
      connected = undefined;
      throw error;
    });
    return connected;
  };
  const refused = { ok: false as const, sentence: UNREACHABLE };
  const through = async <T>(call: (ready: FluxNodeRunPort) => Promise<T>): Promise<T | typeof refused> => {
    try {
      return await call(await port());
    } catch {
      return refused;
    }
  };
  return {
    start: (request) => through((ready) => ready.start(request)) as ReturnType<FluxNodeRunPort["start"]>,
    answer: (runId, eventId, answer, note) => through((ready) => ready.answer(runId, eventId, answer, note)) as ReturnType<FluxNodeRunPort["answer"]>,
    stop: (runId) => through((ready) => ready.stop(runId)) as ReturnType<FluxNodeRunPort["stop"]>,
    control: (runId, action) => through((ready) => ready.control(runId, action)) as ReturnType<FluxNodeRunPort["control"]>,
    read: (runId) => through((ready) => ready.read(runId)) as ReturnType<FluxNodeRunPort["read"]>,
    async *events(runId, after): AsyncIterable<FluxNodeRunEventView> {
      yield* (await port()).events(runId, after);
    }
  };
}
