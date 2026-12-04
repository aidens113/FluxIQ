import { describe, expect, it } from "vitest";
import type { ClientGatewayEvent } from "@fluxiq/contracts/client-gateway";
import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { runWithAutomationStudioRunOverrides } from "../../../../runtime/run-overrides/index.ts";
import type { EnvironmentClientPort } from "../../client/index.ts";
import { environmentNames } from "../../names/index.ts";
import { kioskEnvironment, paymentScreen, receiptScreen } from "../../tests/made-up-environment.ts";
import { environmentClientSession, EnvironmentViewStore } from "../index.ts";

/** A store over kiosks that connect and leave. */
function kiosks() {
  const ready = new Set<string>();
  const handlers = new Set<(event: ClientGatewayEvent) => void>();
  const port: EnvironmentClientPort = {
    sessions: () => [...ready].map((sessionId) => ({ sessionId, status: "ready" as const })),
    onEvent: (handler) => {
      handlers.add(handler);
      return () => handlers.delete(handler);
    },
    execute: async () => ({ status: "unanswered", code: "unused" })
  };
  const store = new EnvironmentViewStore(kioskEnvironment, environmentNames(kioskEnvironment), port);
  store.listen();
  return {
    store,
    choose: () => environmentClientSession(kioskEnvironment, store),
    connect: (sessionId: string, view: EnvironmentView = paymentScreen()) => {
      ready.add(sessionId);
      store.keep(sessionId, view);
    },
    leave: (sessionId: string) => {
      ready.delete(sessionId);
      for (const handler of handlers) handler({ type: "session.disconnected", session: { sessionId } } as unknown as ClientGatewayEvent);
    }
  };
}

describe("the session an action goes to", () => {
  it("is the only one, or is refused without naming any", () => {
    const { choose, connect } = kiosks();
    expect(choose()).toMatchObject({ ok: false, code: "environment.no_client" });
    connect("kiosk.a");
    expect(choose()).toMatchObject({ ok: true, sessionId: "kiosk.a" });
    connect("kiosk.b");
    const refused = choose();
    expect(refused).toMatchObject({ ok: false, code: "environment.client_ambiguous" });
    expect(refused).toHaveProperty("message", "2 Ticket kiosk clients are connected; one must be chosen.");
  });

  it("stays the one a run acts in when another connects, for that run alone", async () => {
    const { choose, connect } = kiosks();
    connect("kiosk.a");
    await runWithAutomationStudioRunOverrides({}, async () => {
      expect(choose()).toMatchObject({ ok: true, sessionId: "kiosk.a" });
      connect("kiosk.b", receiptScreen());
      await Promise.resolve();
      expect(choose()).toMatchObject({ ok: true, sessionId: "kiosk.a" });
    });
    expect(choose(), "outside the run").toMatchObject({ ok: false, code: "environment.client_ambiguous" });
    expect(runWithAutomationStudioRunOverrides({}, choose), "another run").toMatchObject({ ok: false, code: "environment.client_ambiguous" });
  });

  it("is chosen again when the one the run acted in left, and never guessed then either", () => {
    const { choose, connect, leave } = kiosks();
    connect("kiosk.a");
    runWithAutomationStudioRunOverrides({}, () => {
      expect(choose()).toMatchObject({ ok: true, sessionId: "kiosk.a" });
      leave("kiosk.a");
      connect("kiosk.a2");
      expect(choose(), "the same kiosk back under a new session").toMatchObject({ ok: true, sessionId: "kiosk.a2" });
      leave("kiosk.a2");
      connect("kiosk.b");
      connect("kiosk.c");
      expect(choose()).toMatchObject({ ok: false, code: "environment.client_ambiguous" });
    });
  });
});
