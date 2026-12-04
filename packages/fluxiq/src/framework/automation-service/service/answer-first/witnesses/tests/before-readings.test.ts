import { describe, expect, it } from "vitest";
import { automationStudioAnswerFirstBeforeReadingsOf, automationStudioAnswerFirstEarlierBefore } from "../index.ts";

describe("automationStudioAnswerFirstBeforeReadingsOf", () => {
  it("holds a reading per attempt, per service, and the same store for the same service", () => {
    const one = {};
    const other = {};
    automationStudioAnswerFirstBeforeReadingsOf(one).keep("attempt.1", { at: "one" });
    expect(automationStudioAnswerFirstBeforeReadingsOf(one).get("attempt.1")).toEqual({ at: "one" });
    expect(automationStudioAnswerFirstBeforeReadingsOf(other).get("attempt.1")).toBeUndefined();
  });

  it("t1131 finding 10: holds every attempt's, and one kept again is the latest", () => {
    const readings = automationStudioAnswerFirstBeforeReadingsOf({});
    for (let at = 0; at < 400; at += 1) readings.keep(`attempt.${at}`, { at });
    readings.keep("attempt.0", { at: "again" });
    expect(readings.get("attempt.0")).toEqual({ at: "again" });
    for (let at = 1; at < 400; at += 1) expect(readings.get(`attempt.${at}`)).toEqual({ at });
  });
});

describe("automationStudioAnswerFirstEarlierBefore", () => {
  const readings = { get: (attemptId: string) => (attemptId === "attempt.held" ? { held: true } : undefined) };

  it("a new attempt carrying one attempt's acts starts from that attempt's reading where it is held", () => {
    expect(automationStudioAnswerFirstEarlierBefore(readings, { acts: true, from: "attempt.held" })).toEqual({ before: { held: true } });
  });

  it("a new attempt whose earlier reading is not held, or that carries several attempts' acts, is told so", () => {
    expect(automationStudioAnswerFirstEarlierBefore(readings, { acts: true, from: "attempt.gone" })).toEqual({});
    expect(automationStudioAnswerFirstEarlierBefore(readings, { acts: true })).toEqual({});
  });

  it("a carry-on starts from its own reading where it is held, and is told nothing of an earlier attempt where not", () => {
    expect(automationStudioAnswerFirstEarlierBefore(readings, { acts: true, from: "attempt.held", sameAttempt: true })).toEqual({ before: { held: true } });
    expect(automationStudioAnswerFirstEarlierBefore(readings, { acts: true, from: "attempt.gone", sameAttempt: true })).toBeUndefined();
  });

  it("nothing carried is nothing", () => {
    expect(automationStudioAnswerFirstEarlierBefore(readings, { acts: false, from: "attempt.held" })).toBeUndefined();
  });
});
