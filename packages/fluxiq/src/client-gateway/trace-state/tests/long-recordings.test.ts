// What building a recording and walking it ask of the domain grows with the calls, not with their pairs.
import { describe, expect, it } from "vitest";
import type { ClientGatewayTraceEvent } from "../../trace/index.ts";
import { clientGatewayTraceStateRecording } from "../recording.ts";
import { ClientGatewayTraceStateShown } from "../shown.ts";
import type { ClientGatewayTraceStateDomain, ClientGatewayTraceStateRecordedCall } from "../types.ts";
import { ClientGatewayTraceStateWalker } from "../walker.ts";
import { fakeDomain, operation, recorded } from "./fake-domain.ts";

const groupOf = (call: { readonly operation: { readonly actionType: string } }): string => call.operation.actionType;

/** Calls by place, walked as they were recorded: how many times the domain compared two calls or judged an answer. */
function asked(count: number, call: (at: number) => readonly [string, Record<string, unknown>, Record<string, unknown>]): { questions: number; answered: number } {
  let questions = 0;
  const domain: ClientGatewayTraceStateDomain = {
    ...fakeDomain,
    callGroup: groupOf,
    sameCall: (command, other) => {
      questions += 1;
      expect(groupOf(command)).toBe(groupOf(other));
      return JSON.stringify(command.operation.compared) === JSON.stringify(other.operation.compared);
    },
    recordedAnswerFits: () => {
      questions += 1;
      return true;
    }
  };
  const items: ClientGatewayTraceStateRecordedCall[] = Array.from({ length: count }, (_, at) => {
    const [actionType, parameters, answer] = call(at);
    return recorded(at, actionType, parameters, answer);
  });
  const walk = new ClientGatewayTraceStateWalker(clientGatewayTraceStateRecording({ domain, calls: items }), domain);
  const answered = items.filter((item) => walk.answer({ ...item.operation }).status === "answered").length;
  return { questions, answered };
}

describe("a long recording", () => {
  it.each<[string, (at: number) => readonly [string, Record<string, unknown>, Record<string, unknown>]]>([
    ["one act over and over", () => ["press", {}, { status: "ok", at: "a" }]],
    ["an act that changes nothing, over and over", () => ["press", {}, { status: "unchanged", at: "a" }]],
    ["one read over and over", () => ["scan", {}, { status: "ok", at: "a", rows: ["bolt"] }]],
    ["a move over and over", (at) => ["goto", { to: "b" }, { status: "ok", at: `b${at % 3}` }]],
    ["two acts in turn", (at) => (at % 2 === 0 ? ["press", {}, { status: "ok", at: "a" }] : ["pick", { part: "x" }, { status: "ok", at: "a" }])],
    ["acts and reads in turn", (at) => [at % 2 === 0 ? "press" : "scan", {}, { status: "ok", at: "a" }]]
  ])("is built and walked with as many questions a call however long it is: %s", (_name, call) => {
    const short = asked(100, call);
    const long = asked(1_000, call);
    expect(short.answered).toBe(100);
    expect(long.answered).toBe(1_000);
    expect(long.questions / short.questions).toBeLessThan(12);
  });

  it("is never asked of a call of another group, and answers the same as with none", () => {
    const { callGroup: _none, ...ungrouped } = { ...fakeDomain, callGroup: groupOf, sameCall: (command: { readonly operation: { readonly compared: unknown } }, other: ClientGatewayTraceStateRecordedCall) => JSON.stringify(command.operation.compared) === JSON.stringify(other.operation.compared) };
    const items = Array.from({ length: 40 }, (_, at) => recorded(at, ["scan", "press", "goto"][at % 3]!, at % 3 === 2 ? { to: `b${at % 2}` } : {}, { status: "ok", at: `b${Math.floor(at / 3) % 2}` }));
    const answers = (domain: ClientGatewayTraceStateDomain) => {
      const walk = new ClientGatewayTraceStateWalker(clientGatewayTraceStateRecording({ domain, calls: items }), domain);
      return items.map((item) => walk.answer(operation(item.operation.actionType, item.operation.compared.parameters as Record<string, unknown>)));
    };
    expect(answers({ ...ungrouped, callGroup: groupOf })).toEqual(answers(ungrouped));
  });
});

describe("what a long recording's messages show", () => {
  const events = Array.from({ length: 500 }, (_, at) => ({ sequence: at + 1, kind: "inbound", messageType: "client.state_update", payload: { encoding: "text", text: JSON.stringify({ payload: { at } }) }, redactions: [] })) as unknown as ClientGatewayTraceEvent[];

  it("is read once a message, and only of messages asked for", () => {
    let reads = 0;
    const shown = new ClientGatewayTraceStateShown(events, { sightOf: () => ({ position: `p${(reads += 1)}`, state: null }) });
    expect(reads).toBe(0);
    const run = shown.run(null);
    const delivered: number[] = [];
    for (let at = 1; at <= 200; at += 1) {
      delivered.push(at);
      run(delivered);
    }
    expect(shown.at(1)).toEqual({ position: "p1", state: null });
    expect(reads).toBe(200);
  });

  it("is the newest of what was fed that says anything, and the start before any", () => {
    const start = { position: "start", state: null };
    const shown = new ClientGatewayTraceStateShown([], { sightOf: () => undefined });
    expect(shown.run(start)([])).toBe(start);
    expect(shown.run(start)([4, 9])).toBe(start);
  });
});
