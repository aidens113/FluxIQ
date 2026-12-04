// A saved Flow's step whose answer did not come: settled by the view that comes
// after it, except in a run that keeps a command ledger, whose ledger has it.

import { describe, expect, it } from "vitest";
import type { EnvironmentDispatchOutcome, EnvironmentDispatchRequest } from "../../../dispatch/index.ts";
import { plainKioskContext, plainScreen, savedParameters } from "../../../tests/plain-kiosk.ts";
import { settledEnvironmentDispatch } from "../index.ts";

const SLOW = 30_000;
const LOST: EnvironmentDispatchOutcome = { status: "unknown", payload: {}, did: "unknown", lost: true, failure: { category: "ambiguous_or_unknown", code: "client.no_answer", retryable: false, effect: "ambiguous" } };

/** A saved press whose dispatch is this one, and whose screen then says so. */
function pressed(says: string | undefined, outcome: EnvironmentDispatchOutcome, over: Partial<EnvironmentDispatchRequest> = {}) {
  const { context } = plainKioskContext([]);
  let sent = 0;
  const settled = settledEnvironmentDispatch({
    ...context,
    dispatch: async () => {
      sent += 1;
      if (says !== undefined) context.store.accept(context.store.sessions()[0]!, plainScreen(says));
      return outcome;
    }
  });
  return { run: async () => await settled({ outputId: "kiosk.press", parameters: savedParameters(context, "press"), ...over } as EnvironmentDispatchRequest), sent: () => sent };
}

describe("a saved step whose answer did not come", () => {
  it.each([
    ["is done where the screen shows it", "Saved", LOST, { status: "succeeded", did: "acted" }],
    ["did nothing, and may be made again, where the screen shows that", "Ready", LOST, { status: "failed", did: "nothing", failure: { effect: "unacted", retryable: true } }],
    ["is not known where no screen came", undefined, LOST, { status: "unknown", did: "unknown", failure: { effect: "ambiguous", retryable: false } }],
    ["is not known while its client says it runs", "Ready", { ...LOST, failure: { ...LOST.failure!, code: "client_gateway.command_running" } }, { did: "unknown", failure: { effect: "ambiguous", retryable: false } }],
    ["is not known where its step was saved as lasting", "Saved", LOST, { did: "unknown", failure: { effect: "ambiguous", retryable: false } }, { consequences: ["send_or_publish"] }]
  ] as const)("%s", async (_name, says, outcome, expected, over: Partial<EnvironmentDispatchRequest> = {}) => {
    const step = pressed(says, outcome, over);
    expect(await step.run()).toMatchObject(expected);
    expect(step.sent()).toBe(1);
  }, SLOW);

  it("is left as it is in a run that keeps a command ledger", async () => {
    expect(await pressed("Saved", LOST, { commandContext: {} as EnvironmentDispatchRequest["commandContext"] }).run()).toBe(LOST);
  });

  it("is left as it is where it was answered", async () => {
    const answered: EnvironmentDispatchOutcome = { status: "failed", payload: {}, did: "unknown", failure: { category: "action_failed", code: "kiosk.jammed", retryable: true } };
    expect(await pressed("Saved", answered).run()).toBe(answered);
  });
});
