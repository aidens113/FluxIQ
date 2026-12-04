// What the environment itself reads as only a person's to get past, where its
// client's record does not say so: live, replayed and on a saved Flow's run.

import { describe, expect, it } from "vitest";
import type { Environment } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject } from "../../../../../core/index.ts";
import { createEnvironmentDispatcher } from "../../../dispatch/index.ts";
import { kioskContext } from "../../../tests/kiosk-context.ts";
import { kioskEnvironment, receiptScreen } from "../../../tests/made-up-environment.ts";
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

  it.each([[undefined], ["ambiguous" as const]])("shows a step run again as the model may read it, and keeps it as it is saved: %s", async (effect) => {
    const kiosk = checkedKiosk();
    kiosk.client.sendView(busyScreen());
    const id = idOn(await kiosk.open(), '"Amount"');
    const target = savedOn(kiosk.context, "Amount");
    kiosk.answers(check(effect));
    const made = await kiosk.replay("kiosk.type", { target, text: "20.00" });
    expect(made.draft?.input).toEqual({ node: "kiosk.type", consequences: [], parameters: { target: id, text: "20.00" } });
    if (effect !== undefined) expect((made.draft!.ranWith as JsonObject).parameters).toEqual({ target, text: "20.00" });

    // Where its target is no longer shown, it is said by the attributes the model may read, and no id.
    kiosk.answers(() => {
      kiosk.client.sendView(receiptScreen());
      return check(effect)();
    });
    kiosk.client.sendView(busyScreen());
    const gone = await kiosk.replay("kiosk.tap", { target });
    expect((gone.draft!.input as JsonObject).parameters).toEqual({ target: { attributes: { role: "field", text: "Amount", value: "12.50" } } });
  });
});
