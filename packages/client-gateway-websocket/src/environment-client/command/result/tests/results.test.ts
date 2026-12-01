// What an environment client reports for a command it cannot answer from a result it holds: an act that cannot make a
// lasting change is a retryable failure that did nothing, so Core's ordinary retry follows; one that can is unknown,
// and Core never makes it again blindly. The web client reports the same.

import { describe, expect, it } from "vitest";
import { environmentAnswerNotKeptResult, environmentInterruptedResult } from "../index.ts";

const record = { commandId: "command.1", actionType: "kiosk.tap", startedAt: 10 };

describe("environment client interrupted and answer-not-kept results", () => {
  it("reports an interrupted act that cannot last as a retryable failure that did nothing", () => {
    expect(environmentInterruptedResult({ ...record, committing: false }, 20)).toMatchObject({
      commandId: "command.1",
      status: "failed",
      error: "environment_client.interrupted",
      failure: { code: "environment_client.interrupted", retryable: true, effect: "unacted" },
      payload: { status: "interrupted", effect: "unknown" }
    });
  });

  it("reports an interrupted act that can last as unknown, never retried", () => {
    expect(environmentInterruptedResult({ ...record, committing: true }, 20)).toMatchObject({
      status: "unknown",
      failure: { code: "environment_client.interrupted", retryable: false, effect: "ambiguous" }
    });
  });

  it("reports an answer no longer held the same way, and as unknown when it is not known whether the act can last", () => {
    expect(environmentAnswerNotKeptResult("command.2", 30, false)).toMatchObject({ status: "failed", failure: { retryable: true, effect: "unacted" } });
    expect(environmentAnswerNotKeptResult("command.2", 30, true)).toMatchObject({ status: "unknown", failure: { retryable: false, effect: "ambiguous" } });
    expect(environmentAnswerNotKeptResult("command.2", 30, undefined)).toMatchObject({ status: "unknown", failure: { retryable: false, effect: "ambiguous" } });
  });
});
