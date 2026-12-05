// The line of sessions one client held while a trace was recorded (t1142): proved by the recording's own records, each
// point on its own, and refused in plain words otherwise. Recorded through the real gateway and its tap; a record is
// changed or taken away only to show what the line rests on.

import { describe, expect, it } from "vitest";
import { admitClientGatewayTraceForMatching, clientGatewayTraceSessionLine, type ClientGatewayTraceEvent } from "../../index.ts";
import { copiedTraceStore, isClaimRecord, recordedTraceEvents } from "../../trace-replay/tests/trace-copy.ts";
import type { OpenTrace } from "../../tests/trace-tap-support.ts";
import { recordReconnecting, type ReconnectingClient } from "./reconnecting-episode.ts";
import { PROTOCOL } from "./trial-gateway.ts";

// Every command says whether it can make a change that lasts (`ClientGatewayActionCommand.lasting`); these presses cannot.
const PRESS = { actionType: "example.press", parameters: { key: "one" }, lasting: false };
const AGAIN = { actionType: "example.press", parameters: { key: "two" }, lasting: false };
const HERE = { state: { at: "here" } };
const THERE = { state: { at: "there" } };

let recorded = 0;
const episode = (drive: (client: ReconnectingClient) => Promise<void>): Promise<OpenTrace> => recordReconnecting({ traceId: `trace.line.${recorded += 1}`, start: HERE, drive });
const leftAndCameBack = (): Promise<OpenTrace> => episode(async (client) => {
  await client.act(PRESS);
  client.leave();
  await client.comeBack(THERE);
  await client.act(AGAIN);
});
const admitted = (trace: OpenTrace, store = trace.store) => admitClientGatewayTraceForMatching({ store, traceId: trace.traceId, contractVersions: PROTOCOL });
/** The line of `trace` with each event `change` gives in its place, or without it. */
async function lineWith(trace: OpenTrace, change: (event: ClientGatewayTraceEvent) => ClientGatewayTraceEvent | undefined) {
  const events = (await recordedTraceEvents(trace)).flatMap((event) => change(event) ?? []);
  return clientGatewayTraceSessionLine(events);
}
function claimChanged(event: ClientGatewayTraceEvent, session: string, change: (value: Record<string, unknown>) => Record<string, unknown>): ClientGatewayTraceEvent {
  if (!isClaimRecord(event) || event.session !== session || event.payload.encoding !== "json") return event;
  return { ...event, payload: { encoding: "json", value: change(event.payload.value as Record<string, unknown>) } } as ClientGatewayTraceEvent;
}

describe("a client that left and came back while a trace was recorded", () => {
  it("is one line of sessions, and everything recorded on either is read in recorded order", async () => {
    const trace = await leftAndCameBack();
    const admission = await admitted(trace);
    expect(admission.refusal).toBeNull();
    expect(admission.sessions).toEqual(["session-1", "session-2"]);
    expect(admission.operations.map((operation) => [operation.session, operation.compared.parameters])).toEqual([["session-1", { key: "one" }], ["session-2", { key: "two" }]]);
    const fed = admission.deliveries.segments.map((segment) => segment.map(({ event }) => [event.session, event.messageType]));
    // Not the hello that stands for the session; what the client showed where it came back, before the next operation.
    expect(fed).toEqual([
      [["session-1", "client.action_result"], ["session-2", "client.state_update"]],
      [["session-2", "client.action_result"]]
    ]);
  });

  it("is claimed on its new session as Core makes it ready, as the same paired client, with the trusted client id in neither claim", async () => {
    const events = await recordedTraceEvents(await leftAndCameBack());
    const claims = events.filter(isClaimRecord);
    expect(claims.map((event) => [event.session, (event.payload as { value: { pairedClient?: string } }).value.pairedClient])).toEqual([["session-1", "client-1"], ["session-2", "client-1"]]);
    const at = (messageType: string): number => events.findIndex((event) => event.session === "session-2" && event.messageType === messageType);
    expect(at("session.claimed")).toBeLessThan(at("server.session_ready"));
    expect(JSON.stringify(claims)).not.toMatch(/trusted/iu);
  });

  it("is one line where its new session was only asked what became of a command", async () => {
    const trace = await episode(async (client) => {
      await client.lost(PRESS, async () => {
        client.leave();
        await client.comeBack(THERE);
      });
    });
    const admission = await admitted(trace);
    expect(admission.sessions).toEqual(["session-1", "session-2"]);
    expect(admission.deliveries.segments.flat().map(({ kind, event }) => [kind, event.session ?? null, event.messageType])).toEqual([
      ["input", "session-2", "client.state_update"], ["input", "session-2", "client.reconcile_result"], ["deadline", null, "server.execute_action"]
    ]);
  });

  it("is one line where nothing was asked on its new session, so what it showed there is read", async () => {
    const trace = await episode(async (client) => {
      await client.act(PRESS);
      client.leave();
      await client.comeBack(THERE);
    });
    const admission = await admitted(trace);
    expect(admission.sessions).toEqual(["session-1", "session-2"]);
    expect(admission.deliveries.segments.flat().map(({ event }) => event.session)).toEqual(["session-1", "session-2"]);
  });

  it("may leave and come back more than once", async () => {
    const trace = await episode(async (client) => {
      for (const command of [PRESS, AGAIN, PRESS]) {
        await client.act(command);
        client.leave();
        await client.comeBack(THERE);
      }
    });
    expect((await admitted(trace)).sessions).toEqual(["session-1", "session-2", "session-3", "session-4"]);
  });
});

describe("a trace that asked nothing", () => {
  it("is the one session it recorded, whatever a host recorded beside it on a stream of its own", async () => {
    const events = (await recordedTraceEvents(await leftAndCameBack())).filter((event) => event.session === "session-1" && event.messageType !== "server.execute_action");
    const hosts = { ...events[0]!, eventId: "event.host", stream: "control", kind: "control", messageType: "control.child_episode_opened", session: undefined } as unknown as ClientGatewayTraceEvent;
    expect(clientGatewayTraceSessionLine([...events, hosts])).toEqual({ status: "line", sessions: ["session-1"] });
  });
});

describe("sessions a recording does not prove were one client's", () => {
  const refusal = (detail: RegExp) => ({ status: "refused", detail: expect.stringMatching(detail) });

  it("are refused when they were paired as two clients, whatever client id they said", async () => {
    const trace = await episode(async (client) => {
      await client.act(PRESS);
      client.leave();
      await client.another();
      await client.act(AGAIN);
    });
    expect((await admitted(trace)).refusal).toEqual({ reason: "ambiguous_context", detail: expect.stringMatching(/^the trace's operations went to two clients: session-1 and session-2 were paired as different clients$/u) });
  });

  it("are refused when one was still open as the next opened", async () => {
    const trace = await leftAndCameBack();
    expect(await lineWith(trace, (event) => (event.messageType === "session.disconnected" ? undefined : event))).toEqual(refusal(/session-1 was still open when session-2 opened/u));
    const events = await recordedTraceEvents(trace);
    const ended = events.find((event) => event.messageType === "session.disconnected")!;
    const late = [...events.filter((event) => event !== ended), { ...ended, sequence: events.length + 1 }];
    expect(clientGatewayTraceSessionLine(late)).toEqual(refusal(/session-1 was still open when session-2 opened/u));
  });

  it("are refused when a claim names no paired client, or there is none", async () => {
    const trace = await leftAndCameBack();
    for (const session of ["session-1", "session-2"]) {
      expect(await lineWith(trace, (event) => claimChanged(event, session, ({ pairedClient: _pairedClient, ...value }) => value))).toEqual(refusal(new RegExp(`does not say which paired client ${session} was`, "u")));
      expect(await lineWith(trace, (event) => (isClaimRecord(event) && event.session === session ? undefined : event))).toEqual(refusal(new RegExp(`does not say which paired client ${session} was`, "u")));
    }
  });

  it("are refused when they declared different environments, or one declared none", async () => {
    const trace = await leftAndCameBack();
    const declaring = (metadata: Record<string, string>) => lineWith(trace, (event) => claimChanged(event, "session-2", (value) => ({ ...value, view: { ...(value.view as object), metadata } })));
    expect(await declaring({ domainId: "example.elsewhere" })).toEqual(refusal(/clients of two environments: session-1 and session-2 declared different domains/u));
    expect(await declaring({})).toEqual(refusal(/does not say which environment session-2 was a client of/u));
  });

  it("are refused when an operation went back to an earlier one", async () => {
    const trace = await episode(async (client) => {
      await client.act(PRESS);
      client.leave();
      await client.comeBack(THERE);
      await client.act(AGAIN);
      await client.act(PRESS);
    });
    const events = await recordedTraceEvents(trace);
    const last = events.filter((event) => event.messageType === "server.execute_action").at(-1)!;
    expect(await lineWith(trace, (event) => (event === last || event.eventId === last.eventId ? { ...event, session: "session-1" } : event))).toEqual(refusal(/went back to session-1 after session-2 had taken over/u));
  });

  it("are refused when an operation went back to the session the client left, after its new one was asked what became of a command", async () => {
    const trace = await episode(async (client) => {
      await client.lost(PRESS, async () => {
        client.leave();
        await client.comeBack(THERE);
      });
      await client.act(AGAIN);
    });
    const last = (await recordedTraceEvents(trace)).filter((event) => event.messageType === "server.execute_action").at(-1)!;
    expect(await lineWith(trace, (event) => (event.eventId === last.eventId ? { ...event, session: "session-1" } : event))).toEqual(refusal(/went back to session-1 after session-2 had taken over/u));
  });

  it("are refused when some operations name a session and others do not", async () => {
    const trace = await leftAndCameBack();
    const last = (await recordedTraceEvents(trace)).filter((event) => event.messageType === "server.execute_action").at(-1)!;
    expect(await lineWith(trace, (event) => {
      if (event.eventId !== last.eventId) return event;
      const { session: _session, ...rest } = event;
      return rest as ClientGatewayTraceEvent;
    })).toEqual(refusal(/some of the trace's operations name no session and others do/u));
  });

  it("are another client's where nothing was asked of them, and nothing of theirs is read", async () => {
    const trace = await episode(async (client) => {
      await client.act(PRESS);
      client.leave();
      await client.another();
      await client.show(THERE);
    });
    const admission = await admitted(trace);
    expect(admission.refusal).toBeNull();
    expect(admission.sessions).toEqual(["session-1"]);
    expect(admission.deliveries.segments.flat().map(({ event }) => event.messageType)).toEqual(["client.action_result"]);
  });

  it("answer every command with the refusal, never with one session's recording", async () => {
    const trace = await leftAndCameBack();
    const events = (await recordedTraceEvents(trace)).map((event) => claimChanged(event, "session-2", (value) => ({ ...value, pairedClient: "client-2" })));
    const admission = await admitted(trace, await copiedTraceStore(trace, events));
    expect(admission).toMatchObject({ refusal: { reason: "ambiguous_context" }, sessions: [], operations: [], deliveries: { opening: [], segments: [] } });
  });
});
