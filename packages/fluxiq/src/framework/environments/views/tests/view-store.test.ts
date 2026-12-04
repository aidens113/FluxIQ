// What the store keeps of a session is kept while the session is there: an answer
// that comes after it left is kept nowhere, and one that is back starts clean.

import { describe, expect, it } from "vitest";
import type { ClientGatewayEvent } from "@fluxiq/contracts/client-gateway";
import type { EnvironmentClientPort } from "../../client/index.ts";
import { environmentNames } from "../../names/index.ts";
import { kioskEnvironment, paymentScreen, receiptScreen } from "../../tests/made-up-environment.ts";
import { EnvironmentViewStore } from "../index.ts";

const SESSION = "kiosk.a";

function kiosk(listed: boolean) {
  const handlers = new Set<(event: ClientGatewayEvent) => void>();
  const port: EnvironmentClientPort = {
    sessions: () => (listed ? [{ sessionId: SESSION, status: "ready" }] : []),
    onEvent: (handler) => {
      handlers.add(handler);
      return () => handlers.delete(handler);
    },
    execute: async () => ({ status: "unanswered", code: "unused" })
  };
  const names = environmentNames(kioskEnvironment);
  const store = new EnvironmentViewStore(kioskEnvironment, names, port);
  store.listen();
  const emit = (event: unknown): void => {
    for (const handler of handlers) handler(event as ClientGatewayEvent);
  };
  const kept: string[] = [];
  store.onKept((sessionId) => kept.push(sessionId));
  const session = { sessionId: SESSION, clientId: "client.a" };
  return {
    store, kept,
    sends: (view: unknown) => emit({ type: "client.state_update", session, message: { id: "message.1", payload: { state: { view }, metadata: { domainId: names.domainId, inputId: names.viewInput } } } }),
    leaves: () => emit({ type: "session.disconnected", session })
  };
}

describe("a session's views", () => {
  it("are the ones it sent and the ones its answers carried, while it is there", () => {
    const { store, sends } = kiosk(true);
    sends(paymentScreen());
    expect(store.accept(SESSION, receiptScreen())).toBe(true);
    expect(store.latest(SESSION)).toEqual(receiptScreen());
  });

  it("are kept as what a view is declared to hold, whatever else the client wrote in them", () => {
    const { store, sends } = kiosk(true);
    const written = paymentScreen();
    sends({ made: "by the client", ...written, nodes: written.nodes.map((node) => ({ ...node, made: "by the client" })) });
    expect(store.latest(SESSION)).toEqual(written);
  });

  it.each([["still listed", true], ["no longer listed", false]])("are not kept from an answer that comes after it left: %s", (_name, listed) => {
    const { store, kept, sends, leaves } = kiosk(listed);
    sends(paymentScreen());
    leaves();
    expect(store.accept(SESSION, receiptScreen())).toBe(false);
    expect(store.accept(SESSION, { nonsense: true })).toBe(false);
    expect(store.latest(SESSION)).toBeUndefined();
    expect(store.rejected(SESSION)).toBeUndefined();
    expect(store.sessions()).toEqual([]);
    expect(kept).toEqual([SESSION]);
  });

  it("start clean once it is back", () => {
    const { store, sends, leaves } = kiosk(true);
    sends(paymentScreen());
    sends({ nonsense: true });
    expect(store.rejected(SESSION)).toBeDefined();
    leaves();
    store.accept(SESSION, paymentScreen());
    sends(receiptScreen());
    expect(store.latest(SESSION)).toEqual(receiptScreen());
    expect(store.rejected(SESSION)).toBeUndefined();
  });
});
