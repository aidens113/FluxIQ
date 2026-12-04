// What a client says as anyone may read it: its words are screened for secrets,
// and what it captured is never read.

import { environmentHeldValues } from "@fluxiq/contracts/environment-nodes";
import type { AutomationStudioFailureRecord } from "@fluxiq/contracts/automation";
import { describe, expect, it } from "vitest";
import { screenEnvironmentClientAnswer } from "../index.ts";

describe("a client's answer", () => {
  const held = environmentHeldValues(["desk-5521", 4821]);

  it("has the span of its message that repeats a secret replaced, and the rest stands", () => {
    expect(screenEnvironmentClientAnswer({ message: "Desk 5521 turned 4,821 down, item 12" }, held, "code").message).toBe("[withheld] turned [withheld] down, item 12");
    expect(screenEnvironmentClientAnswer({ message: "Nothing here" }, held, "code").message).toBe("Nothing here");
  });

  it("has its failure's words screened, and a code that repeats a secret becomes the result's own", () => {
    const failure = { category: "unexpected_state", code: "desk-5521.gone", retryable: false, expected: "desk-5521 to stay", actual: "4821 was gone" } as unknown as AutomationStudioFailureRecord;
    expect(screenEnvironmentClientAnswer({ error: "failed.desk-5521", failure, status: "failed" }, held, "kiosk.tap.failed"))
      .toEqual({ error: "kiosk.tap.failed", failure: { category: "unexpected_state", code: "kiosk.tap.failed", retryable: false, expected: "[withheld] to stay", actual: "[withheld] was gone" }, status: "failed" });
    expect(screenEnvironmentClientAnswer({ error: "terminal.busy" }, held, "kiosk.tap.failed")).toEqual({ error: "terminal.busy" });
  });

  it("has what it captured handed on as it was, whatever it repeats", () => {
    const answer = { message: "kept", data: { note: "at desk-5521", count: 4821, list: ["4821", true, null], "on desk-5521": 1 } };
    expect(screenEnvironmentClientAnswer(answer, held, "code").data).toBe(answer.data);
  });
});
