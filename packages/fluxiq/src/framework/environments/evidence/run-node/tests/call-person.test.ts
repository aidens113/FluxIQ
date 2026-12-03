// What the environment itself reads as only a person's to get past, where its
// client's record does not say so: live, replayed and on a saved Flow's run.

import { describe, expect, it } from "vitest";
import type { Environment } from "@fluxiq/contracts/environment-nodes";
import { createEnvironmentDispatcher } from "../../../dispatch/index.ts";
import { kioskContext } from "../../../tests/kiosk-context.ts";
import { kioskEnvironment } from "../../../tests/made-up-environment.ts";
import type { EnvironmentClientOutcome } from "../../../client/index.ts";
import { busyKiosk, busyScreen, idOn, savedOn } from "./busy-kiosk.ts";

/** The kiosk whose `result` reads a check the client only names. */
const checking: Environment = { ...kioskEnvironment, result: (reply) => ({ ...kioskEnvironment.result(reply), ...(reply.error === "kiosk.age_check" ? { personNeeded: true as const } : {}) }) };

function checkedKiosk() {
  const { dispatch: _dispatch, environment: _environment, ...base } = kioskContext();
  return busyKiosk({ ...base, environment: checking, dispatch: createEnvironmentDispatcher({ ...base, environment: checking }) });
}

const check = (effect?: "unacted" | "ambiguous"): (() => EnvironmentClientOutcome) => () => ({ status: "answered", result: { commandId: "command", status: "failed", error: "kiosk.age_check", ...(effect === undefined ? {} : { failure: { category: "unexpected_state", code: "kiosk.age_check", retryable: true, effect } }) } });

describe("a check only the environment's own reading names", () => {
  it("is the person's on a live call, sent once, and is no step that was made", async () => {
    const kiosk = checkedKiosk();
    kiosk.client.sendView(busyScreen());
    const amount = idOn(await kiosk.open(), '"Amount"');
    kiosk.answers(check());
    const answer = await kiosk.run("kiosk.tap", { target: amount });
    expect(answer).toMatchObject({ personNeeded: true, effectApplied: false, draft: { effect: "observe", proposes: false } });
    expect(kiosk.client.commands).toHaveLength(1);
  });

  it.each([[undefined], ["ambiguous" as const]])("is the person's on a replayed step and a saved one, with what the client said of the act kept: %s", async (effect) => {
    const kiosk = checkedKiosk();
    kiosk.client.sendView(busyScreen());
    kiosk.answers(check(effect));
    const target = savedOn(kiosk.context, "Amount");
    expect(await kiosk.replay("kiosk.tap", { target })).toMatchObject({ personNeeded: true, resultCode: "core.replay.failed", effectApplied: false });
    expect(kiosk.client.commands).toHaveLength(1);
    const saved = await kiosk.context.dispatch({ outputId: "kiosk.tap", parameters: { target } });
    expect(saved).toMatchObject({ status: "failed", payload: {}, failure: { category: "user_intervention_required", retryable: false, ...(effect === undefined ? { code: "environment.person_needed" } : { code: "kiosk.age_check", effect }) } });
  });
});
