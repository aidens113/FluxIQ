// What a person must connect, put on an attempt's answer and read back off it.
import { describe, expect, it } from "vitest";
import { automationStudioAnswerFirstAnswerToConnect, automationStudioAnswerFirstConnectOfAnswer } from "../index.ts";

const CONNECT = "Connect a Kiosk client, then carry this on.";

describe("what a person must connect, carried on the answer", () => {
  it("is read back off the answer that carries it, and off no other", () => {
    const answer = automationStudioAnswerFirstAnswerToConnect({ status: "answered" } as Parameters<typeof automationStudioAnswerFirstAnswerToConnect>[0], CONNECT);
    expect(automationStudioAnswerFirstConnectOfAnswer(answer)).toBe(CONNECT);
    expect(automationStudioAnswerFirstConnectOfAnswer({})).toBeUndefined();
    expect(automationStudioAnswerFirstConnectOfAnswer(undefined)).toBeUndefined();
  });
});
