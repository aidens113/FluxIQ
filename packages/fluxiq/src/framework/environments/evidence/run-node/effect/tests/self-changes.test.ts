// What a client's environment changes by itself is kept only while it is there:
// of a node until it leaves the view, and of a session until it leaves.

import { describe, expect, it } from "vitest";
import type { ClientGatewayEvent } from "@fluxiq/contracts/client-gateway";
import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { environmentNodeRules } from "../../../../../../runtime/environment-nodes/index.ts";
import type { EnvironmentClientPort } from "../../../../client/index.ts";
import { environmentNames } from "../../../../names/index.ts";
import { EnvironmentViewStore } from "../../../../views/index.ts";
import { lockerEnvironment } from "../../tests/parcel-lockers.ts";
import { ENVIRONMENT_NO_SELF_CHANGES, EnvironmentSelfChanges } from "../index.ts";
import { tickingLockers, tickingScreen } from "./ticking-lockers.ts";

const TICKS = [60, 59, 58].map((seconds) => tickingScreen({ seconds }));
const NO_CLOCK = { ...TICKS[2]!, nodes: TICKS[2]!.nodes.filter(({ ref }) => ref !== "r-clock") };

describe("what changes by itself", () => {
  it("is known once it was seen to twice, and stays while its node does", () => {
    const { changes, sessionId, idle } = tickingLockers();
    idle(...TICKS, tickingScreen({ seconds: 58, held: 5 }));
    expect([...changes.mask(sessionId).attributes.keys()]).toEqual(["r-clock"]);
  });

  it("is forgotten when its node leaves the view, also what was seen once", () => {
    const { changes, sessionId, idle } = tickingLockers();
    idle(...TICKS, NO_CLOCK);
    expect(changes.mask(sessionId).attributes.size).toBe(0);
    idle(TICKS[2]!, tickingScreen({ seconds: 57 }), NO_CLOCK, TICKS[2]!, tickingScreen({ seconds: 56 }));
    expect(changes.mask(sessionId).attributes.size).toBe(0);
    idle(tickingScreen({ seconds: 55 }));
    expect(changes.mask(sessionId).attributes.size).toBe(1);
  });

  it("is forgotten when its node leaves during a call", () => {
    const { changes, sessionId, idle, store } = tickingLockers();
    idle(...TICKS);
    const ended = changes.acting(sessionId);
    store.accept(sessionId, NO_CLOCK);
    ended(store.latest(sessionId));
    expect(changes.mask(sessionId).attributes.size).toBe(0);
  });

  it("is forgotten when another node stands under its ref", () => {
    const { changes, sessionId, idle } = tickingLockers();
    const votes = [12, 13, 14].map((count) => tickingScreen({ votes: count }));
    idle(...votes);
    expect([...changes.mask(sessionId).attributes.keys()]).toEqual(["r-vote"]);
    idle({ ...votes[2]!, nodes: votes[2]!.nodes.map((node) => (node.ref === "r-vote" ? { ...node, attributes: { ...node.attributes, slot: "close" } } : node)) });
    expect(changes.mask(sessionId).attributes.size).toBe(0);
  });

  it("is forgotten when the view no longer says it of itself", () => {
    const { changes, sessionId, idle } = tickingLockers();
    const says = (context: Record<string, string>): EnvironmentView => ({ ...tickingScreen(), context });
    idle(says({ now: "1" }), says({ now: "2" }), says({ now: "3" }));
    expect([...changes.mask(sessionId).context]).toEqual(["now"]);
    idle(says({}));
    expect(changes.mask(sessionId).context.size).toBe(0);
  });

  it("goes with its session, and neither a call that ends after it nor a late answer brings it back", () => {
    const handlers = new Set<(event: ClientGatewayEvent) => void>();
    const session = { sessionId: "lockers.1", clientId: "client.1" };
    const port: EnvironmentClientPort = {
      sessions: () => [{ sessionId: session.sessionId, status: "ready" }],
      onEvent: (handler) => {
        handlers.add(handler);
        return () => handlers.delete(handler);
      },
      execute: async () => ({ status: "unanswered", code: "unused" })
    };
    const store = new EnvironmentViewStore(lockerEnvironment, environmentNames(lockerEnvironment), port);
    store.listen();
    const changes = EnvironmentSelfChanges.of(store, environmentNodeRules(lockerEnvironment));
    for (const view of TICKS) store.keep(session.sessionId, view);
    expect(changes.mask(session.sessionId).attributes.size).toBe(1);
    const ended = changes.acting(session.sessionId);
    for (const handler of handlers) handler({ type: "session.disconnected", session } as unknown as ClientGatewayEvent);
    expect(changes.mask(session.sessionId)).toBe(ENVIRONMENT_NO_SELF_CHANGES);
    store.accept(session.sessionId, tickingScreen({ seconds: 57 }));
    ended(store.latest(session.sessionId));
    changes.acting(session.sessionId)(undefined);
    expect(changes.mask(session.sessionId), "nothing is kept for a session that left").toBe(ENVIRONMENT_NO_SELF_CHANGES);
    store.keep(session.sessionId, tickingScreen({ seconds: 56 }));
    store.keep(session.sessionId, tickingScreen({ seconds: 55 }));
    expect(changes.mask(session.sessionId).attributes.size, "one that is back starts clean").toBe(0);
  });
});
