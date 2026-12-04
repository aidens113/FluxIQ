// What a client showed, for a domain that reads it: each recorded call's own, from the trace's
// messages; the places the calls stand at; calls compared by the domain rather than by key; and
// a step that found no target. The robot's state update names the aisle it is in, and a part's
// label there: the labels are the aisle's own, so one part may have two.

import { describe, expect, it } from "vitest";
import type { ClientGatewayTraceEvent } from "../../trace/index.ts";
import { ClientGatewayService } from "../../service.ts";
import { CLIENT_GATEWAY_PROTOCOL_VERSION, type ClientGatewayActionCommand, type ClientGatewayActionResult } from "../../index.ts";
import { recordEpisode, stateUpdate, succeeded } from "../../trace-matcher/tests/episode-recording.ts";
import { ClientGatewayTraceStateEngine } from "../engine.ts";
import { clientGatewayTraceStateRecordedCalls } from "../recorded-calls.ts";
import { clientGatewayTraceStateRecording } from "../recording.ts";
import { ClientGatewayTraceStateShown } from "../shown.ts";
import type { ClientGatewayTraceStateDomain, ClientGatewayTraceStateSight } from "../types.ts";
import { CLIENT_GATEWAY_TRACE_STATE_UNPLACED } from "../unplaced.ts";
import { ClientGatewayTraceStateWalker } from "../walker.ts";
import { fakeDomain, operation, recorded } from "./fake-domain.ts";

/** What the robot shows: the aisle, and which part each label is there. */
const sight = (at: string, labels: Readonly<Record<string, string>> = {}): ClientGatewayTraceStateSight => ({ position: at, state: labels });
const partOf = (shown: ClientGatewayTraceStateSight | null | undefined, label: unknown): unknown => (shown === null || shown === undefined ? undefined : (shown.state as Record<string, unknown>)[String(label)]);

const seeing: ClientGatewayTraceStateDomain = {
  ...fakeDomain,
  readAnswer: (answer) => fakeDomain.readAnswer(answer === null ? null : { ...(answer.payload as object), ...answer }),
  sightOf: ({ payload }) => {
    const state = payload.state as { at?: unknown; labels?: unknown } | undefined;
    return typeof state?.at === "string" ? sight(state.at, typeof state.labels === "string" ? JSON.parse(state.labels) as Record<string, string> : {}) : undefined;
  },
  sameCall: (command, call) => {
    if (command.operation.actionType !== call.operation.actionType) return false;
    const [left, right] = [command.operation, call.operation].map((each) => (each.compared.parameters as { label?: unknown } | null)?.label);
    return left === undefined ? command.operation.key === call.operation.key : partOf(command.sight, left) !== undefined && partOf(command.sight, left) === partOf(call.before, right);
  }
};

function event(sequence: number, kind: ClientGatewayTraceEvent["kind"], messageType: string, payload: ClientGatewayTraceEvent["payload"], session = "session-1"): ClientGatewayTraceEvent {
  return {
    traceId: "trace", eventId: `event-${sequence}`, stream: "gateway", sequence, source: { id: null, sequence: null }, session,
    time: { logicalMs: sequence, observedAt: "2026-01-01T00:00:00.000Z", sourceTimestamp: null }, kind, messageType,
    correlation: { commandId: null, recordingId: null, causationEventId: null, owner: null, observationRevision: null, baseRevision: null },
    payloadSchema: null, payload, artifactIds: [], referencedDigests: [], provenance: { episodeId: "episode", origin: "live" }, redactions: []
  };
}
const claimed = (sequence: number, at: string, session?: string) => event(sequence, "lifecycle", "session.claimed", { encoding: "json", value: { held: [{ state: { at } }] } }, session);
const update = (sequence: number, at: string, session?: string) => event(sequence, "inbound", "client.state_update", { encoding: "text", text: JSON.stringify({ payload: { state: { at } } }) }, session);
const command = (sequence: number, commandId: string, session?: string) => event(sequence, "outbound", "server.execute_action", { encoding: "json", value: { payload: { commandId, actionType: "pick", parameters: {} } } }, session);
const answer = (sequence: number, commandId: string, state: object, session?: string) => event(sequence, "inbound", "client.action_result", { encoding: "text", text: JSON.stringify({ payload: { commandId, status: "ok", state } }) }, session);

const callsOf = (events: readonly ClientGatewayTraceEvent[], sessions?: readonly string[]) => clientGatewayTraceStateRecordedCalls(events, new ClientGatewayTraceStateShown(events, seeing), sessions).calls;
const positions = (events: readonly ClientGatewayTraceEvent[], sessions?: readonly string[]) =>
  callsOf(events, sessions).map((call) => [call.before?.position ?? null, call.after?.position ?? null]);

describe("what a client showed", () => {
  it("is read of each call, from what Core held, what its answer says and what the client sent of itself", () => {
    expect(positions([claimed(1, "a"), command(2, "c1"), answer(3, "c1", { at: "b" }), update(4, "c"), command(5, "c2"), answer(6, "c2", {}), update(7, "d")])).toEqual([["a", "c"], ["c", "d"]]);
  });

  it("is each session's own", () => {
    expect(positions([claimed(1, "a"), claimed(2, "x", "session-2"), command(3, "c1"), update(4, "y", "session-2"), command(5, "c2", "session-2"), answer(6, "c1", {})])).toEqual([["a", "a"], ["y", "y"]]);
  });

  it("is, for a client that came back, what it showed there: the call before it left led to that, never to what it showed before", () => {
    const line = ["session-1", "session-2"];
    const before = [claimed(1, "a"), command(2, "c1"), answer(3, "c1", { at: "b" })];
    expect(positions([...before, update(4, "y", "session-2"), command(5, "c2", "session-2"), answer(6, "c2", { at: "z" }, "session-2")], line)).toEqual([["a", "y"], ["y", "z"]]);
    // At the end of the recording too, where nothing was asked of it after it came back.
    expect(positions([...before, update(4, "y", "session-2")], line)).toEqual([["a", "y"]]);
    expect(callsOf([...before, update(4, "y", "session-2"), command(5, "c2", "session-2")], line).map((call) => call.unseen)).toEqual([undefined, undefined]);
  });

  it("is not known where a client came back and had shown nothing yet, and the call says so", () => {
    const line = ["session-1", "session-2"];
    const events = [claimed(1, "a"), command(2, "c1"), answer(3, "c1", { at: "b" }), command(4, "c2", "session-2"), answer(5, "c2", { at: "z" }, "session-2"), command(6, "c3", "session-2")];
    expect(positions(events, line)).toEqual([["a", null], [null, "z"], ["z", "z"]]);
    expect(callsOf(events, line).map((call) => call.unseen)).toEqual([undefined, true, undefined]);
    // A recording that held no start screen is not one a client came back in.
    expect(callsOf([command(1, "c1")], ["session-1"])[0]).not.toHaveProperty("unseen");
  });

  it("is unknown once a state update was withheld, never what it was before", () => {
    const withheld = { ...event(3, "inbound", "client.state_update", { encoding: "json", value: {} }), redactions: [{ path: "", reason: "secret" as const }] } as ClientGatewayTraceEvent;
    expect(positions([claimed(1, "a"), command(2, "c1"), withheld, command(4, "c2")])).toEqual([["a", null], [null, null]]);
  });

  it("is not read for a domain that reads none", () => {
    const { calls } = clientGatewayTraceStateRecordedCalls([claimed(1, "a"), command(2, "c1")]);
    expect(calls[0]).not.toHaveProperty("before");
  });
});

describe("a recording of what the client showed", () => {
  it("places each call where the client was, whatever its answer says, and leads an act where the client was next", () => {
    const recording = clientGatewayTraceStateRecording({ domain: seeing, calls: [
      recorded(0, "pick", { part: "x" }, { status: "ok" }, { before: sight("a"), after: sight("b") }),
      recorded(1, "scan", {}, { status: "ok", rows: ["r"] }, { before: sight("b"), after: sight("b2") }),
      recorded(2, "pick", { part: "y" }, { status: "ok" }, { before: sight("b2"), after: sight("c") })
    ] });
    expect(recording.startNode).toBe("a#0");
    expect(recording.entries.map((entry) => [entry.node, entry.nodeAfter])).toEqual([["a#0", "b#0"], ["b#0", "b#0"], ["b2#0", "c#0"]]);
    expect(recording.endNode).toBe("c#0");
  });

  it("places a call made where a client came back unseen nowhere, not where the client was before it left", () => {
    const recording = clientGatewayTraceStateRecording({ domain: seeing, calls: [
      recorded(0, "pick", { part: "x" }, { status: "ok" }, { before: sight("a"), after: null }),
      recorded(1, "pick", { part: "y" }, { status: "ok" }, { before: null, after: sight("z"), unseen: true })
    ] });
    expect(recording.entries.map((entry) => [entry.node, entry.nodeAfter])).toEqual([["a#0", "a#0"], ["?#0", "z#0"]]);
  });

  it("answers nothing from where a client came back unseen, whatever is sent there, and says why", () => {
    const recording = clientGatewayTraceStateRecording({ domain: fakeDomain, calls: [
      recorded(0, "scan", { shelf: 1 }, { status: "ok", at: "a", rows: ["r"] }),
      recorded(1, "pick", { part: "x" }, { status: "ok" }),
      recorded(2, "pick", { part: "y" }, { status: "ok" }, { unseen: true }),
      recorded(3, "pick", { part: "z" }, { status: "ok" })
    ] });
    const walked = (): ClientGatewayTraceStateWalker => {
      const walk = new ClientGatewayTraceStateWalker(recording, fakeDomain);
      expect(walk.answer(operation("scan", { shelf: 1 }))).toMatchObject({ status: "answered", entry: 0 });
      expect(walk.standsBeforeUnseen).toBe(false);
      expect(walk.answer(operation("pick", { part: "x" }))).toMatchObject({ status: "answered", entry: 1 });
      expect(walk.standsBeforeUnseen).toBe(true);
      return walk;
    };
    // The very call the recording holds there, another one, and a read.
    for (const sent of [operation("pick", { part: "y" }), operation("pick", { part: "elsewhere" }), operation("scan", { shelf: 9 })]) {
      expect(walked().answer(sent)).toMatchObject({ status: "gap", code: "client_view_not_recorded" });
    }
    // What the run did before is still its own: an act it repeats is a repeat, and what it does after is after it.
    expect(walked().answer(operation("pick", { part: "x" }))).toMatchObject({ status: "gap", code: "would_repeat_act" });
    const after = walked();
    after.answer(operation("pick", { part: "y" }));
    expect(after.answer(operation("pick", { part: "z" }))).toMatchObject({ status: "gap", code: "after_unrecorded_act" });
  });

  it("compares calls as the domain does: one part under two labels is one, and one label on two parts is not", () => {
    const recording = clientGatewayTraceStateRecording({ domain: seeing, calls: [
      recorded(0, "press", { label: "1" }, { status: "ok" }, { before: sight("a", { 1: "bolt" }), after: sight("a") }),
      recorded(1, "press", { label: "7" }, { status: "ok" }, { before: sight("b", { 7: "bolt" }), after: sight("b") }),
      recorded(2, "press", { label: "1" }, { status: "ok" }, { before: sight("c", { 1: "nut" }), after: sight("c") })
    ] });
    const [first, second, third] = recording.entries.map((entry) => entry.key);
    expect(second).toBe(first);
    expect(third).not.toBe(first);
    const walk = new ClientGatewayTraceStateWalker(recording, seeing);
    expect(walk.answer(operation("press", { label: "9" }), sight("a", { 9: "bolt" }))).toMatchObject({ status: "answered", entry: 0 });
    expect(new ClientGatewayTraceStateWalker(recording, seeing).answer(operation("press", { label: "1" }), sight("a", { 1: "screw" })).status).toBe("gap");
  });

  it("asks whether an answer stands with what both sides showed", () => {
    const asked: unknown[] = [];
    const domain: ClientGatewayTraceStateDomain = { ...seeing, recordedAnswerFits: (_operation, _answer, between) => asked.push([between?.sight?.position, between?.recorded.before?.position]) > 0 };
    const recording = clientGatewayTraceStateRecording({ domain, calls: [recorded(0, "pick", { part: "x" }, { status: "ok" }, { before: sight("a"), after: sight("b") })] });
    new ClientGatewayTraceStateWalker(recording, domain).answer(operation("pick", { part: "x" }), sight("elsewhere"));
    expect(asked).toEqual([["elsewhere", "a"]]);
  });
});

describe("the engine, for a domain that reads what the client shows", () => {
  async function run(drive: (execute: (command: ClientGatewayActionCommand) => Promise<ClientGatewayActionResult>) => Promise<void>) {
    const { trace } = await recordEpisode({ traceId: "trace.state.shown", script: () => [{ delayMs: 1, act: (client, commandId) => client.say(succeeded(commandId, { done: true })) }], drive: async (episode) => {
      await episode.execute({ lasting: true, actionType: "scan", parameters: {} });
      await episode.say(stateUpdate({ at: "a", labels: JSON.stringify({ 1: "bolt" }) }));
      await episode.execute({ lasting: true, actionType: "press", parameters: { label: "1" } });
      await episode.say(stateUpdate({ at: "b", labels: JSON.stringify({ 4: "nut" }) }));
      await episode.execute({ lasting: true, actionType: "press", parameters: { label: "4" } });
    } });
    let current: string | undefined;
    const gateway = new ClientGatewayService({ commandTimeoutMs: 60_000, reconcileAnswerMs: 5_000, channelScope: { current: () => current } });
    const engine = await ClientGatewayTraceStateEngine.load({ store: trace.store, traceId: trace.traceId, gateway, clock: { advance: async () => undefined }, contractVersions: { protocol: CLIENT_GATEWAY_PROTOCOL_VERSION }, domain: seeing });
    const session = engine.attach("scope.shown");
    current = "scope.shown";
    await drive(async (sent) => {
      const result = await gateway.executeAction(session.sessionId, sent).result;
      await engine.settled();
      return result;
    });
    const report = engine.report();
    await gateway.close();
    return report;
  }
  const press = (label: string): ClientGatewayActionCommand => ({ lasting: true, actionType: "press", parameters: { label } });
  const unplaced = (label: string): ClientGatewayActionCommand => ({ ...press(label), parameters: {}, metadata: { [CLIENT_GATEWAY_TRACE_STATE_UNPLACED]: { fields: ["parameters.label"] } } });

  it("compares a command by what the run was shown when it was sent", async () => {
    const report = await run(async (execute) => {
      await execute({ lasting: true, actionType: "scan", parameters: {} });
      expect((await execute(press("1"))).status).toBe("succeeded");
      expect((await execute(press("4"))).status).toBe("succeeded");
    });
    expect(report.gaps).toEqual([]);
    expect(report.matchedOperations).toHaveLength(3);
  });

  it("keeps a step that found no target as the run's gap when it went no further, on that step", async () => {
    const report = await run(async (execute) => {
      await execute({ lasting: true, actionType: "scan", parameters: {} });
      await execute(press("1"));
      expect(await execute(unplaced("8"))).toMatchObject({ status: "failed", failure: { effect: "unacted" } });
      await execute(unplaced("8"));
    });
    expect(report.gaps).toEqual([expect.objectContaining({ ordinal: 4, actionType: "press", reason: "missing_transition", cause: "state_rule", fields: ["parameters.label"], wentOn: false })]);
    expect(report.verdict).toMatchObject({ verdict: "inconclusive", reasons: ["missing_transition"] });
  });

  it("says nothing of one once the run went on, nor where the run did all the recording holds", async () => {
    const went = await run(async (execute) => {
      await execute({ lasting: true, actionType: "scan", parameters: {} });
      await execute(unplaced("8"));
      await execute(press("1"));
      await execute(press("4"));
    });
    expect(went.gaps).toEqual([]);
    const done = await run(async (execute) => {
      await execute({ lasting: true, actionType: "scan", parameters: {} });
      await execute(press("1"));
      await execute(press("4"));
      await execute(unplaced("8"));
    });
    expect(done).toMatchObject({ gaps: [], verdict: { verdict: "pass" } });
  });
});
