// What a stopped build answers its caller: how its attempt ended, where it ended, and what it threw where nothing is held. A
// Flow the offline engine could not run on its recordings failed the attempt with that cause, and a Stop that came after
// does not hide it (the HARD RULE, "the offline engine is never left out").
import { describe, expect, it } from "vitest";
import { flowBootstrapPhaseFailure } from "../../../../../../runtime/flow-authoring/bootstrap/index.ts";
import type { AutomationStudioGenerateFlowBootstrapAdaptationAnswered } from "../../../flow-bootstrap-commands/index.ts";
import { automationStudioAnswerFirstAnswerOnStop, automationStudioAnswerFirstHoldAnswer } from "../index.ts";

const ANSWER = { status: "answered" } as unknown as AutomationStudioGenerateFlowBootstrapAdaptationAnswered;
const stopped = (cause?: unknown) => Object.assign(new DOMException("Build stopped. The Flow was not promoted.", "AbortError"), { cause });

function held(): object {
  const request = {};
  automationStudioAnswerFirstHoldAnswer(request, ANSWER);
  return request;
}

describe("a stopped build's answer", () => {
  it("is how its attempt ended", () => {
    expect(automationStudioAnswerFirstAnswerOnStop(held(), stopped())).toBe(ANSWER);
    expect(automationStudioAnswerFirstAnswerOnStop(held(), stopped(new Error("cut off")))).toBe(ANSWER);
  });

  it("is what it threw where no attempt ended, and for anything that is not a Stop", () => {
    const threw = stopped();
    expect(() => automationStudioAnswerFirstAnswerOnStop({}, threw)).toThrow(threw);
    const other = new Error("not a Stop");
    expect(() => automationStudioAnswerFirstAnswerOnStop(held(), other)).toThrow(other);
  });

  it("is the offline engine's failure where the attempt had failed with it before the Stop", () => {
    const failure = flowBootstrapPhaseFailure("post_provider_validation", undefined, "flow_bootstrap.offline_engine_failed", new Error("The recordings could not be read."));
    let threw: unknown;
    try {
      automationStudioAnswerFirstAnswerOnStop(held(), stopped(failure));
    } catch (error) {
      threw = error;
    }
    expect(threw).toBe(failure);
  });
});
