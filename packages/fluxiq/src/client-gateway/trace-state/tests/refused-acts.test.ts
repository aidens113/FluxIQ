// What a recorded refusal or no-op of an act answers (rule 3), and what a page move is answered by:
// only where it was recorded, and only what the domain says stands for the command.
import { describe, expect, it } from "vitest";
import { clientGatewayTraceStateRecording } from "../recording.ts";
import type { ClientGatewayTraceStateDomain, ClientGatewayTraceStateRecordedCall } from "../types.ts";
import { ClientGatewayTraceStateWalker } from "../walker.ts";
import { calls, fakeDomain, operation, recorded } from "./fake-domain.ts";

const ok = (at: string) => ({ status: "ok", at });
const unchanged = (at: string) => ({ status: "unchanged", at });
const failed = (at: string) => ({ status: "failed", at });

function walker(items: readonly ClientGatewayTraceStateRecordedCall[], domain: ClientGatewayTraceStateDomain = fakeDomain): ClientGatewayTraceStateWalker {
  return new ClientGatewayTraceStateWalker(clientGatewayTraceStateRecording({ domain, calls: items }), domain);
}

describe("an act the recording holds no landed answer for", () => {
  it("is answered with the no-op or failure recorded at this place, with these acts done", () => {
    expect(walker(calls(["scan", {}, ok("a")], ["press", {}, unchanged("a")])).answer(operation("press"))).toMatchObject({ status: "answered", rule: "act_recorded_no_effect", entry: 1 });
    expect(walker(calls(["scan", {}, ok("a")], ["press", {}, failed("a")])).answer(operation("press"))).toMatchObject({ status: "answered", rule: "act_recorded_failure", entry: 1 });
  });

  it.each([["no-op", unchanged], ["failure", failed]] as const)("is a gap at another place than the %s was recorded at, and the run is off the recording", (_name, answer) => {
    const walk = walker(calls(["scan", {}, ok("a")], ["goto", { to: "b" }, ok("b")], ["scan", {}, ok("b")], ["pick", { part: "x" }, ok("b")], ["press", {}, answer("b")]));
    expect(walk.answer(operation("press"))).toMatchObject({ status: "gap", code: "other_position", refusedEntry: 4 });
    expect(walk.hasLeftRecording).toBe(true);
    const noActBetween = walker(calls(["scan", {}, ok("a")], ["goto", { to: "b" }, ok("b")], ["press", {}, answer("b")]));
    expect(noActBetween.answer(operation("press"))).toMatchObject({ status: "gap", code: "other_position", refusedEntry: 2 });
  });

  it.each([["no-op", unchanged], ["failure", failed]] as const)("is a gap where other acts were done when the %s was recorded, and the run is off the recording", (_name, answer) => {
    const walk = walker(calls(["scan", {}, ok("a")], ["press", {}, answer("a")], ["pick", { part: "x" }, ok("a")], ["scan", {}, ok("a")]));
    walk.answer(operation("pick", { part: "x" }));
    expect(walk.answer(operation("press"))).toMatchObject({ status: "gap", code: "state_changed_by_act", refusedEntry: 1 });
    expect(walk.hasLeftRecording).toBe(true);
  });

  it("is never told it failed by a call that was never answered, or whose answer was withheld", () => {
    const unanswered = walker(calls(["scan", {}, ok("a")], ["press", {}, null]));
    expect(unanswered.answer(operation("press"))).toMatchObject({ status: "gap", code: "incomplete_capture" });
    expect(unanswered.hasLeftRecording).toBe(true);
    expect(walker([recorded(0, "press", {}, failed("a"), { redacted: true })]).answer(operation("press"))).toMatchObject({ status: "gap", code: "redacted_input" });
  });

  it("is never told it failed by a call whose answer was lost, even when the wait differs, and stops there", () => {
    for (const status of ["interrupted", "unknown", "timed_out"] as const) {
      const walk = walker([recorded(0, "press", { waitMs: 500 }, { status, at: "a" }, { latencyMs: 500 })]);
      expect(walk.answer(operation("press", { waitMs: 600 }))).toMatchObject({ status: "gap", code: "act_answer_lost", refusedEntry: 0 });
      expect(walk.hasLeftRecording).toBe(true);
      expect(walk.answer(operation("scan"))).toMatchObject({ status: "gap", code: "after_unrecorded_act" });
    }
  });

  it("takes a later succeeded retry when the earlier recorded attempt of that act lost its answer", () => {
    const walk = walker(calls(["scan", {}, ok("a")], ["press", {}, { status: "interrupted", at: "a" }], ["press", {}, ok("b")]));
    expect(walk.answer(operation("press"))).toMatchObject({ status: "answered", rule: "act", entry: 2 });
    expect(walk.hasLeftRecording).toBe(false);
  });

  it("is a gap where the refusal came after this command would have stopped waiting", () => {
    const walk = walker([recorded(0, "press", { waitMs: 500 }, failed("a"), { latencyMs: 400 })]);
    expect(walk.answer(operation("press", { waitMs: 100 }))).toMatchObject({ status: "gap", code: "wait_shorter_than_recorded" });
  });

  it("hears each recorded answer in turn, then the last", () => {
    const walk = walker(calls(["scan", {}, ok("a")], ["press", {}, failed("a")], ["press", {}, unchanged("a")]));
    expect([1, 2, 3].map(() => walk.answer(operation("press")))).toMatchObject([{ rule: "act_recorded_failure", entry: 1 }, { rule: "act_recorded_no_effect", entry: 2 }, { rule: "act_recorded_no_effect", entry: 2 }]);
  });
});

describe("a page move", () => {
  const refusing: ClientGatewayTraceStateDomain = { ...fakeDomain, recordedAnswerFits: (sent) => (sent.compared.parameters as { readonly strict?: boolean }).strict !== true };
  const strict = { to: "b", strict: true };

  it.each([["landed", ok("b")], ["failed", failed("a")]] as const)("is a gap, its place lost, where the recorded answer that %s does not stand for it", (_name, answer) => {
    const walk = walker(calls(["scan", {}, ok("a")], ["goto", strict, answer], ["scan", {}, ok("b")]), refusing);
    expect(walk.answer(operation("goto", strict))).toMatchObject({ status: "gap", code: "argument_mismatch", refusedEntry: 1 });
    expect(walk.hasLeftRecording).toBe(true);
  });

  it("goes where the one that stands for it went", () => {
    const asked = { ...fakeDomain, recordedAnswerFits: (_sent: unknown, answer: { readonly at?: unknown } | null) => answer?.at === "c" } as ClientGatewayTraceStateDomain;
    const walk = walker(calls(["scan", {}, ok("a")], ["goto", { to: "b" }, ok("b")], ["goto", { to: "b" }, ok("c")]), asked);
    expect(walk.answer(operation("goto", { to: "b" }))).toMatchObject({ status: "answered", rule: "page_move", entry: 2 });
  });
});
