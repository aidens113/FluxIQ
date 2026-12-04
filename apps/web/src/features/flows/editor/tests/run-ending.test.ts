import { describe, expect, it } from "vitest";
import { runEnding } from "../run-ending";

describe("what a run's ending is called in the Flow editor", () => {
  it("says which client to connect when the run waits for one, in Core's words", () => {
    expect(runEnding({ status: "waiting_for_person", waitingReason: "client", waitingFor: "Connect a Kiosk client, then carry this on." })).toEqual({ label: "Waiting for you. Connect a Kiosk client, then carry this on", tone: "warn" });
  });

  it("calls every other wait a wait for the person, and no ending a failure", () => {
    expect(runEnding({ status: "waiting_for_person", waitingReason: "person", waitingFor: "Sign in." })).toEqual({ label: "Waiting for you", tone: "warn" });
    expect(runEnding({ status: "achieved" })).toEqual({ label: "Passed", tone: "ok" });
    expect(runEnding({ status: "budget_out" })).toEqual({ label: "Ran out of budget", tone: "warn" });
    expect(runEnding({ status: "stopped" })).toEqual({ label: "Stopped", tone: "neutral" });
  });
});
