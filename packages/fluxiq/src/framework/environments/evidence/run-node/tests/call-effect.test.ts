// What came of an act, read from the views: a lost answer is settled by looking
// and a lasting act never made again on a guess; an act that changed nothing did
// nothing, however much the screen ticks by itself; and what only a person can
// get past is a person's.

import { describe, expect, it } from "vitest";
import type { EnvironmentClientOutcome } from "../../../client/index.ts";
import { environmentRouteState } from "../../../host-runtime/index.ts";
import { automationStudioLlmEvidenceRepeatGuard } from "../../../../../runtime/llm/repeat-guard/index.ts";
import { busyKiosk, busyScreen, done, idOn, reads, savedOn } from "./busy-kiosk.ts";

const SLOW = 30_000;
const noAnswer: () => EnvironmentClientOutcome = () => ({ status: "unanswered", code: "client.no_answer" });
const PAID = { change: { "r-pay": reads({ text: "Paid" }) } };

describe("an act whose answer was lost", () => {
  it("is done when its control shows it, and is not made again", async () => {
    const kiosk = busyKiosk();
    kiosk.client.sendView(busyScreen());
    const pay = idOn(await kiosk.open(), '"Pay"');
    kiosk.answers(() => {
      setTimeout(() => kiosk.client.sendView(busyScreen(PAID)), 30);
      return noAnswer();
    });
    const answer = await kiosk.run("kiosk.pay", { target: pay, amount: 12.5 });
    expect(answer).toMatchObject({ resultCode: "kiosk.pay.done", effectApplied: true, draft: { proposes: true } });
    expect(String(answer.evidence.note)).toContain("did not come");
    expect(answer.failure).toBeUndefined();
    expect(kiosk.client.commands).toHaveLength(1);
  }, SLOW);

  it.each([["no screen since", undefined], ["a screen that shows nothing of it", busyScreen({ seconds: 59 })]])("is uncertain when it lasts and nothing settles it, and is never made again: %s", async (_name, after) => {
    const kiosk = busyKiosk();
    kiosk.client.sendView(busyScreen());
    const pay = idOn(await kiosk.open(), '"Pay"');
    kiosk.answers(() => {
      if (after) kiosk.client.sendView(after);
      return noAnswer();
    });
    const answer = await kiosk.run("kiosk.pay", { target: pay, amount: 12.5 });
    expect(answer).toMatchObject({ resultCode: "client.no_answer", resultReason: "outcome_uncertain", effectApplied: false, failure: { effect: "ambiguous", retryable: false }, draft: { proposes: false } });
    expect(String(answer.evidence.note)).toContain("not made again");
    expect(kiosk.client.commands).toHaveLength(1);

    const replayed = busyKiosk();
    replayed.client.sendView(busyScreen());
    replayed.answers(noAnswer);
    expect(await replayed.replay("kiosk.pay", { target: savedOn(replayed.context, "Pay"), amount: 12.5 })).toMatchObject({ resultCode: "core.replay.failed", resultReason: "outcome_uncertain", failure: { effect: "ambiguous" } });
    expect(replayed.client.commands).toHaveLength(1);
  }, SLOW);

  it("is made again when it does not last and the screen shows it did not happen", async () => {
    const kiosk = busyKiosk();
    kiosk.client.sendView(busyScreen());
    const amount = idOn(await kiosk.open(), '"Amount"');
    kiosk.answers(() => {
      kiosk.client.sendView(busyScreen());
      return noAnswer();
    }, () => done(busyScreen({ change: { "r-amount": reads({ value: "20.00" }) } })));
    expect(await kiosk.run("kiosk.type", { target: amount, text: "20.00" })).toMatchObject({ resultCode: "kiosk.type.done", effectApplied: true });
    expect(kiosk.client.commands).toHaveLength(2);
  }, SLOW);
});

describe("an act that changed nothing", () => {
  it("did nothing, although a clock on the screen ticks by itself, and the repeat guard sees one state", async () => {
    const kiosk = busyKiosk();
    kiosk.client.sendView(busyScreen());
    const opened = await kiosk.open();
    for (const seconds of [59, 58, 57]) kiosk.client.sendView(busyScreen({ seconds }));
    let seconds = 57;
    kiosk.answers(() => done(busyScreen({ seconds: seconds -= 1 })));
    const first = await kiosk.run("kiosk.tap", { target: idOn(opened, '"Harbour tour"') });
    expect(first).toMatchObject({ resultCode: "kiosk.tap.no_effect", effectApplied: false, evidence: { ok: false, code: "kiosk.tap.no_effect", attempts: 4 }, draft: { proposes: false } });
    expect(first.stateDigests?.before).toBe(first.stateDigests?.after);

    const guard = automationStudioLlmEvidenceRepeatGuard();
    const input = { node: "kiosk.tap" };
    guard.recorded({ callId: "call.1", toolId: "core.run_node", input, stateBefore: first.stateDigests!.before!, stateAfter: first.stateDigests!.after!, effect: "mutate", proposes: false, effectApplied: first.effectApplied, refused: true });
    kiosk.client.sendView(busyScreen({ seconds: 12 }));
    kiosk.answers(() => done());
    const later = await kiosk.run("kiosk.tap", { target: idOn(first, '"Harbour tour"') });
    expect(guard.blocks("core.run_node", input, later.stateDigests!.before)).toMatchObject({ outcome: "failed" });
  }, SLOW);

  it("is not made again when its answer shows up late", async () => {
    const kiosk = busyKiosk();
    kiosk.client.sendView(busyScreen());
    const amount = idOn(await kiosk.open(), '"Amount"');
    kiosk.answers(() => {
      setTimeout(() => kiosk.client.sendView(busyScreen({ change: { "r-heading": reads({ text: "Amount chosen" }) } })), 600);
      return done(busyScreen());
    });
    expect(await kiosk.run("kiosk.tap", { target: amount })).toMatchObject({ resultCode: "kiosk.tap.done", effectApplied: true });
    expect(kiosk.client.commands).toHaveLength(1);
  }, SLOW);

  it("is not made again when it lasts, and says the screen shows nothing of it", async () => {
    const kiosk = busyKiosk();
    kiosk.client.sendView(busyScreen());
    const pay = idOn(await kiosk.open(), '"Pay"');
    kiosk.answers(() => done(busyScreen()));
    const answer = await kiosk.run("kiosk.pay", { target: pay, amount: 12.5 });
    expect(answer).toMatchObject({ resultCode: "kiosk.pay.done", effectApplied: true });
    expect(String(answer.evidence.note)).toContain("nothing in the screen changed");
    expect(kiosk.client.commands).toHaveLength(1);
  }, SLOW);

  it("is not judged where the screen cannot show it, as on a field that keeps a secret", async () => {
    const kiosk = busyKiosk();
    kiosk.client.sendView(busyScreen());
    const pin = idOn(await kiosk.open(), '"PIN"');
    kiosk.answers(() => done(busyScreen()));
    expect(await kiosk.run("kiosk.type", { target: pin, text: "0000" })).toMatchObject({ resultCode: "kiosk.type.done" });
    expect(kiosk.client.commands).toHaveLength(1);
  }, SLOW);

  it("fails a replayed step too", async () => {
    const kiosk = busyKiosk();
    kiosk.client.sendView(busyScreen());
    kiosk.answers(() => done(busyScreen()));
    expect(await kiosk.replay("kiosk.tap", { target: savedOn(kiosk.context, "Amount") })).toMatchObject({ resultCode: "core.replay.failed", effectApplied: false, evidence: { code: "kiosk.tap.no_effect" } });
  }, SLOW);
});

describe("a change that answers an act late", () => {
  it("is never taken as the screen's own, however often it comes", async () => {
    const kiosk = busyKiosk();
    kiosk.client.sendView(busyScreen());
    let answer = await kiosk.open();
    for (const count of [1, 2, 3]) {
      const shown = busyScreen({ change: { "r-heading": reads({ text: `Basket ${count}` }) } });
      kiosk.answers(() => done());
      answer = await kiosk.run("kiosk.tap", { target: idOn(answer, '"Harbour tour"') });
      kiosk.client.sendView(shown);
    }
    const again = busyScreen({ change: { "r-heading": reads({ text: "Basket 4" }) } });
    kiosk.client.execute = async (_session, command) => {
      kiosk.client.commands.push(command);
      return done(again);
    };
    const before = kiosk.client.commands.length;
    expect(await kiosk.run("kiosk.tap", { target: idOn(answer, '"Harbour tour"') })).toMatchObject({ resultCode: "kiosk.tap.done", effectApplied: true });
    expect(kiosk.client.commands).toHaveLength(before + 1);
  }, SLOW);
});

describe("a call only a person can get past", () => {
  const check = (effect?: "unacted" | "ambiguous"): (() => EnvironmentClientOutcome) => () => ({ status: "answered", result: { commandId: "command", status: "failed", failure: { category: "user_intervention_required", code: "kiosk.age_check", retryable: false, ...(effect === undefined ? {} : { effect }) } } });

  it("is the person's, sent once, and never stands as a step that was not made", async () => {
    const kiosk = busyKiosk();
    kiosk.client.sendView(busyScreen());
    const amount = idOn(await kiosk.open(), '"Amount"');
    kiosk.answers(check("unacted"));
    expect(await kiosk.run("kiosk.tap", { target: amount })).toMatchObject({ personNeeded: true, effectApplied: false, failure: { category: "user_intervention_required" }, draft: { effect: "observe", proposes: false } });
    expect(kiosk.client.commands).toHaveLength(1);
  });

  it("stands as made once the person cleared it, where it lasts and the client does not say otherwise", async () => {
    const kiosk = busyKiosk();
    kiosk.client.sendView(busyScreen());
    const pay = idOn(await kiosk.open(), '"Pay"');
    kiosk.answers(check());
    expect(await kiosk.run("kiosk.pay", { target: pay, amount: 12.5 })).toMatchObject({ personNeeded: true, draft: { effect: "mutate", proposes: true } });
    expect(kiosk.client.commands).toHaveLength(1);
  });

  it("is the person's on a replayed step too", async () => {
    const kiosk = busyKiosk();
    kiosk.client.sendView(busyScreen());
    kiosk.answers(check("unacted"));
    expect(await kiosk.replay("kiosk.tap", { target: savedOn(kiosk.context, "Amount") })).toMatchObject({ personNeeded: true, resultCode: "core.replay.failed" });
    expect(kiosk.client.commands).toHaveLength(1);
  });
});

describe("what every answer reports for routing", () => {
  it("is the route state of the screen as it now stands, from the opening look on", async () => {
    const kiosk = busyKiosk();
    kiosk.client.sendView(busyScreen());
    const opened = await kiosk.open();
    expect(opened.routeState).toEqual(environmentRouteState(kiosk.context.rules, busyScreen()));
    kiosk.answers(() => done(busyScreen(PAID)));
    const answer = await kiosk.run("kiosk.pay", { target: idOn(opened, '"Pay"'), amount: 12.5 });
    expect(answer.routeState).toEqual(environmentRouteState(kiosk.context.rules, busyScreen(PAID)));
    expect(answer.routeState).not.toEqual(opened.routeState);
  });
});
