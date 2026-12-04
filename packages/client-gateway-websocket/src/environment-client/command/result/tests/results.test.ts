// What an environment client reports for a command it cannot answer from a result it holds: whether its act can make a
// lasting change or not, nobody knows what it did, so it is unknown, never retried blindly, and Core settles it by
// looking at what the environment shows after it. The web client reports the same.

import { describe, expect, it } from "vitest";
import { environmentAnswerNotKeptResult, environmentInterruptedResult } from "../index.ts";

const record = { commandId: "command.1", actionType: "kiosk.tap", startedAt: 10 };

describe("environment client interrupted and answer-not-kept results", () => {
  it.each([true, false])("reports an interrupted act as unknown, whether it can last or not (committing: %s)", (committing) => {
    expect(environmentInterruptedResult({ ...record, committing }, 20)).toMatchObject({
      commandId: "command.1",
      status: "unknown",
      error: "environment_client.interrupted",
      failure: { category: "ambiguous_or_unknown", code: "environment_client.interrupted", retryable: false, effect: "ambiguous" },
      payload: { status: "interrupted", effect: "unknown" }
    });
  });

  it("reports an answer no longer held as unknown the same way", () => {
    expect(environmentAnswerNotKeptResult("command.2", 30)).toMatchObject({
      commandId: "command.2",
      status: "unknown",
      failure: { category: "ambiguous_or_unknown", retryable: false, effect: "ambiguous" },
      payload: { commandId: "command.2", status: "answer_not_kept", effect: "unknown" }
    });
  });
});
