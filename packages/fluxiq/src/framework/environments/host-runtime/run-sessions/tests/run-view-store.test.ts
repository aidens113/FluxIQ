import { describe, expect, it } from "vitest";
import type { AutomationStudioHostResourcePort } from "../../../../../runtime/automation-host/index.ts";
import { AutomationStudioHostLeaseScope, AutomationStudioHostResourceScheduler } from "../../../../../runtime/project-agents/host-resources/index.ts";
import { AutomationStudioChannelScope } from "../../../../automation-service/environment/index.ts";
import type { EnvironmentClientPort } from "../../../client/index.ts";
import { environmentNames } from "../../../names/index.ts";
import { kioskEnvironment, paymentScreen } from "../../../tests/made-up-environment.ts";
import { environmentClientSession } from "../../../views/index.ts";
import { EnvironmentRunViewStore, type EnvironmentActingClient, type EnvironmentRunClients } from "../index.ts";

type Client = ReturnType<EnvironmentRunClients["sessions"]>[number];

function storeOf(clients: readonly Client[], acting?: () => EnvironmentActingClient | undefined): EnvironmentRunViewStore {
  const port: EnvironmentClientPort = { sessions: () => clients.map(({ sessionId }) => ({ sessionId, status: "ready" as const })), onEvent: () => () => undefined, execute: async () => ({ status: "unanswered", code: "unused" }) };
  const store = new EnvironmentRunViewStore(kioskEnvironment, environmentNames(kioskEnvironment), port, { sessions: () => clients, ...(acting ? { acting } : {}) });
  for (const { sessionId } of clients) store.keep(sessionId, paymentScreen());
  return store;
}

/** Runs `work` holding a lease on one session, as a run given its own client does. */
async function leased<T>(sessionId: string, work: () => Promise<T>): Promise<T> {
  let epoch = 0;
  const port: AutomationStudioHostResourcePort = { capacity: 1, acquire: () => ({ resourceKey: `kiosk:${sessionId}`, epoch: (epoch += 1), sessionId }), release: () => undefined };
  return await new AutomationStudioHostLeaseScope(new AutomationStudioHostResourceScheduler(port)).run({ role: "run", briefId: "run.1" }, work);
}

describe("the sessions a run may act in", () => {
  it("leave out a client a person records in, one that left, and one the engine manages for other runs", () => {
    const store = storeOf([{ sessionId: "kiosk.a" }, { sessionId: "kiosk.recording", activeRecordingId: "recording.1" }, { sessionId: "kiosk.left", disconnectedAt: 5 }, { sessionId: "kiosk.managed", managedHostId: "host.1" }]);
    expect(store.sessions()).toEqual(["kiosk.a"]);
    expect(environmentClientSession(kioskEnvironment, store)).toMatchObject({ ok: true, sessionId: "kiosk.a" });
  });

  it("are the one its lease lends it, with several ready, and never another when that one is gone", async () => {
    const store = storeOf([{ sessionId: "kiosk.a" }, { sessionId: "kiosk.b", managedHostId: "host.1" }]);
    await leased("kiosk.b", async () => expect(environmentClientSession(kioskEnvironment, store)).toMatchObject({ ok: true, sessionId: "kiosk.b" }));
    await leased("kiosk.gone", async () => expect(environmentClientSession(kioskEnvironment, store)).toMatchObject({ ok: false, code: "environment.no_client" }));
  });

  it("are the one the run names, and only the person's own", () => {
    let acting: EnvironmentActingClient | undefined;
    const store = storeOf([{ sessionId: "kiosk.a", operatorUserId: "user.ana" }, { sessionId: "kiosk.b", operatorUserId: "user.ana" }, { sessionId: "kiosk.c", operatorUserId: "user.bo" }], () => acting);
    expect(store.sessions()).toEqual(["kiosk.a", "kiosk.b", "kiosk.c"]);
    acting = { operatorUserId: "user.ana" };
    expect(environmentClientSession(kioskEnvironment, store)).toMatchObject({ ok: false, message: "2 Ticket kiosk clients are connected; one must be chosen." });
    acting = { operatorUserId: "user.ana", sessionId: "kiosk.b" };
    expect(environmentClientSession(kioskEnvironment, store)).toMatchObject({ ok: true, sessionId: "kiosk.b" });
    acting = { operatorUserId: "user.ana", sessionId: "kiosk.c" };
    expect(environmentClientSession(kioskEnvironment, store)).toMatchObject({ ok: false, code: "environment.no_client" });
  });

  it("are an offline channel's own inside it, whatever the live run holds", async () => {
    const store = storeOf([{ sessionId: "kiosk.recording", managedHostId: "host.1" }], () => ({ operatorUserId: "user.ana" }));
    await leased("kiosk.live", async () => AutomationStudioChannelScope.run("channel.trace.1", async () => expect(store.sessions()).toEqual(["kiosk.recording"])));
  });
});
