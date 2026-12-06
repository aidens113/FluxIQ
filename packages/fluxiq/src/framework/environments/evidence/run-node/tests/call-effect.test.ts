// What came of an act, read from the views: a lost answer is settled by looking
// and a lasting act never made again on a guess; an act that changed nothing did
// nothing, and one beside which only what ticks by itself moved is not known; and
// what only a person can get past is a person's.

import { describe, expect, it } from "vitest";
import type { EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject } from "../../../../../core/index.ts";
import { AUTOMATION_STUDIO_DEFAULT_NODE_RETRY_POLICY } from "../../../../../engine/automation/index.ts";
import { environmentNodeIdentityRecord, environmentViewNodes } from "../../../../../runtime/environment-nodes/index.ts";
import type { EnvironmentClientOutcome } from "../../../client/index.ts";
import { receiptScreen } from "../../../tests/made-up-environment.ts";
import { environmentRouteState } from "../../../host-runtime/index.ts";
import { automationStudioLlmEvidenceRepeatGuard } from "../../../../../runtime/llm/repeat-guard/index.ts";
import { busyKiosk, busyScreen, done, idOn, reads, savedOn } from "./busy-kiosk.ts";
import { lockerNode, lockers, lockerScreen } from "./parcel-lockers.ts";

const SLOW = 30_000;
const BACKOFF = AUTOMATION_STUDIO_DEFAULT_NODE_RETRY_POLICY.backoffMs;
/** Once the last look at what an act did is over, and before it is made again. */
const PAST_THE_LOOK_MS = Math.max(...BACKOFF) + BACKOFF[0]! / 2;
const noAnswer: () => EnvironmentClientOutcome = () => ({ status: "unanswered", code: "client.no_answer" });
const PAID = { change: { "r-pay": reads({ text: "Paid" }) } };

describe("an act whose answer was lost", () => {
  it("is done when it does not last and its screen changed, and is not made again", async () => {
    const kiosk = busyKiosk();
    kiosk.client.sendView(busyScreen());
    const amount = idOn(await kiosk.open(), '"Amount"');
    kiosk.answers(() => {
      setTimeout(() => kiosk.client.sendView(busyScreen({ change: { "r-amount": reads({ value: "20.00" }) } })), 30);
      return noAnswer();
    });
    const answer = await kiosk.run("kiosk.type", { target: amount, text: "20.00" });
    expect(answer).toMatchObject({ resultCode: "kiosk.type.done", effectApplied: true, draft: { proposes: true } });
    expect(String(answer.evidence.note)).toContain("did not come");
    expect(answer.failure).toBeUndefined();
    expect(kiosk.client.commands).toHaveLength(1);
  }, SLOW);

  it("is done when it lasts and its control now stands chosen with nothing else changed", async () => {
    const { client, look, idOf, run } = lockers();
    client.sendView(lockerScreen({ chosen: false }));
    const target = idOf(await look(), '"Express"');
    client.execute = async (_session, command) => {
      client.commands.push(command);
      client.sendView(lockerScreen({ chosen: true }));
      return noAnswer();
    };
    expect(await run("press", { target }, { consequences: ["send_or_publish"] })).toMatchObject({ resultCode: "lockers.press.done", effectApplied: true });
    expect(client.commands).toHaveLength(1);
  }, SLOW);

  it.each<[string, EnvironmentView | undefined]>([
    ["no screen since", undefined],
    ["a screen that shows nothing of it", busyScreen({ seconds: 59 })],
    ["its control reads otherwise", busyScreen({ change: { "r-pay": reads({ text: "Paid" }) } })],
    ["its control is gone", busyScreen({ change: { "r-pay": () => undefined } })],
    ["another screen", receiptScreen()],
    ["a screen that says it was signed out", { ...busyScreen(), context: { session: "expired" } }]
  ])("is uncertain when it lasts and nothing settles it, and is never made again: %s", async (_name, after) => {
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
  it("did nothing, although a clock on the screen ticks by itself between acts, and the repeat guard sees one state", async () => {
    const kiosk = busyKiosk();
    kiosk.client.sendView(busyScreen());
    const opened = await kiosk.open();
    for (const seconds of [59, 58, 57]) kiosk.client.sendView(busyScreen({ seconds }));
    kiosk.answers(() => done(busyScreen({ seconds: 57 })));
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

  it.each(["live", "replay"] as const)("is not known, and made once, where only a clock that ticks by itself moved with it: %s", async (path) => {
    const kiosk = busyKiosk();
    kiosk.client.sendView(busyScreen());
    const opened = await kiosk.open();
    for (const seconds of [59, 58, 57]) kiosk.client.sendView(busyScreen({ seconds }));
    kiosk.answers(() => done(busyScreen({ seconds: 56 })));
    const answer = path === "live" ? await kiosk.run("kiosk.tap", { target: idOn(opened, '"Harbour tour"') }) : await kiosk.replay("kiosk.tap", { target: savedOn(kiosk.context, "Harbour tour") });
    expect(answer).toMatchObject({ resultCode: path === "live" ? "kiosk.tap.done" : "core.replay.replayed", effectApplied: true });
    if (path === "live") expect(String(answer.evidence.note)).toContain("cannot show whether it did anything");
    expect(kiosk.client.commands).toHaveLength(1);
  }, SLOW);

  it("is not known, and not made again, where its answer was lost and only a clock that ticks by itself moved", async () => {
    const kiosk = busyKiosk();
    kiosk.client.sendView(busyScreen());
    const opened = await kiosk.open();
    for (const seconds of [59, 58, 57]) kiosk.client.sendView(busyScreen({ seconds }));
    kiosk.answers(() => {
      kiosk.client.sendView(busyScreen({ seconds: 56 }));
      return noAnswer();
    });
    expect(await kiosk.run("kiosk.tap", { target: idOn(opened, '"Harbour tour"') })).toMatchObject({ resultReason: "outcome_uncertain", failure: { effect: "ambiguous", retryable: false } });
    expect(kiosk.client.commands).toHaveLength(1);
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

  it("is done once when the screen goes unsettled right after it succeeds and then settles on a new screen", async () => {
    const kiosk = busyKiosk();
    kiosk.client.sendView(busyScreen());
    const amount = idOn(await kiosk.open(), '"Amount"');
    kiosk.answers(() => {
      setTimeout(() => kiosk.client.sendView(busyScreen({ settled: false })), 15);
      setTimeout(() => kiosk.client.sendView(receiptScreen()), 60);
      return done(busyScreen());
    });
    const answer = await kiosk.run("kiosk.tap", { target: amount });
    expect(answer).toMatchObject({ resultCode: "kiosk.tap.done", effectApplied: true, draft: { proposes: true } });
    expect(String(answer.evidence.view)).toContain("Receipt");
    expect(answer.evidence.note).toBeUndefined();
    expect(kiosk.client.commands).toHaveLength(1);
  }, SLOW);

  it.each([["live", false], ["live", true], ["replay", false], ["replay", true]] as const)("is not known, and not made again, when only what ticks by itself moved after it: %s, its answer lost %s", async (path, lost) => {
    const kiosk = busyKiosk();
    kiosk.client.sendView(busyScreen());
    const target = idOn(await kiosk.open(), '"Harbour tour"');
    for (const seconds of [59, 58, 57]) kiosk.client.sendView(busyScreen({ seconds }));
    kiosk.answers(() => {
      // After the look, and before the act would be made again: the look waits out its window for an answer, and takes the first view that comes for a lost one.
      setTimeout(() => kiosk.client.sendView(busyScreen({ seconds: 56 })), lost ? BACKOFF[0]! / 2 : PAST_THE_LOOK_MS);
      if (!lost) return done(busyScreen({ seconds: 57 }));
      kiosk.client.sendView(busyScreen({ seconds: 57 }));
      return noAnswer();
    });
    const answer = path === "live" ? await kiosk.run("kiosk.tap", { target }) : await kiosk.replay("kiosk.tap", { target: savedOn(kiosk.context, "Harbour tour") });
    expect(answer).toMatchObject(lost ? { effectApplied: false, resultReason: "outcome_uncertain", failure: { effect: "ambiguous", retryable: false } } : { effectApplied: true, evidence: { note: expect.stringContaining("cannot show whether it did anything") } });
    expect(kiosk.client.commands).toHaveLength(1);
  }, SLOW);

  it.each(["live", "replay"] as const)("is not made again when what it did shows on its own control just before that, beside others that come and go by themselves: %s", async (path) => {
    const kiosk = busyKiosk();
    const spinning = (turn: number, held: EnvironmentNode["attributes"] = {}): EnvironmentView => busyScreen({ change: { "r-ticket-2": (node) => ({ ...node, ref: `r-turn-${turn}` }), "r-ticket-0": reads(held) } });
    kiosk.client.sendView(spinning(0));
    const target = idOn(await kiosk.open(), '"Harbour tour"');
    for (const turn of [1, 2, 3]) kiosk.client.sendView(spinning(turn));
    kiosk.answers(() => {
      setTimeout(() => kiosk.client.sendView(spinning(3, { value: "held" })), PAST_THE_LOOK_MS);
      return done(spinning(3));
    });
    const answer = path === "live" ? await kiosk.run("kiosk.tap", { target }) : await kiosk.replay("kiosk.tap", { target: savedOn(kiosk.context, "Harbour tour") });
    expect(answer).toMatchObject({ resultCode: path === "live" ? "kiosk.tap.done" : "core.replay.replayed", effectApplied: true });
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

describe("an act on a control that changes by itself", () => {
  const tour = (count: number): EnvironmentView => busyScreen({ change: { "r-ticket-0": reads({ text: `Harbour tour (${count})` }) } });
  /** A kiosk opened, whose ticket line then ticks with nobody acting. */
  const watched = async () => {
    const kiosk = busyKiosk();
    kiosk.client.sendView(tour(11));
    await kiosk.open();
    for (const count of [12, 13, 14]) kiosk.client.sendView(tour(count));
    return kiosk;
  };

  it.each([["its control changed", 15], ["nothing changed", 14]])("is made once and stands as done where the client says so: %s", async (_name, count) => {
    const kiosk = await watched();
    const target = idOn(await kiosk.open(), "Harbour tour");
    const before = kiosk.client.commands.length;
    kiosk.answers(() => done(tour(count)));
    const answer = await kiosk.run("kiosk.tap", { target });
    expect(answer).toMatchObject({ resultCode: "kiosk.tap.done", effectApplied: true, draft: { proposes: true } });
    expect(String(answer.evidence.note ?? "").includes("cannot show whether it did anything")).toBe(count === 14);
    expect(kiosk.client.commands).toHaveLength(before + 1);
  }, SLOW);

  it.each([["its control changed", 15], ["nothing changed", 14]])("is made once as a replayed step: %s", async (_name, count) => {
    const kiosk = await watched();
    const before = kiosk.client.commands.length;
    const saved = environmentNodeIdentityRecord(kiosk.context.rules, environmentViewNodes(tour(14)).find(({ ref }) => ref === "r-ticket-0")!) as unknown as JsonObject;
    kiosk.answers(() => done(tour(count)));
    expect(await kiosk.replay("kiosk.tap", { target: saved })).toMatchObject({ resultCode: "core.replay.replayed", effectApplied: true });
    expect(kiosk.client.commands).toHaveLength(before + 1);
  }, SLOW);

  it("says the line of it that changed", async () => {
    const kiosk = await watched();
    const target = idOn(await kiosk.open(), "Harbour tour");
    kiosk.answers(() => done(tour(15)));
    expect((await kiosk.run("kiosk.tap", { target })).draft?.changed).toEqual([{ words: "Harbour tour (15)", how: "rose" }]);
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

describe("what a call did, as its step keeps it", () => {
  it("is every line it changed, however many, so nothing is said to be left out", async () => {
    for (const notes of [20, 3]) {
      const { client, look, idOf, run } = lockers();
      client.sendView(lockerScreen());
      const target = idOf(await look(), '"Release"');
      const after = lockerScreen({ extra: Array.from({ length: notes }, (_each, at) => lockerNode(`r-note-${at}`, { kind: "note", label: `Parcel ${at} moved` })) });
      client.answer = () => ({ status: "succeeded", payload: { view: after as unknown as JsonObject } });
      const answer = await run("press", { target }, { consequences: [] });
      expect(answer.draft?.changed).toHaveLength(notes);
      expect(answer.evidence).not.toHaveProperty("leftOut");
    }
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

// A client whose connection dropped while it acted, and that came back on a new session before Core heard of the act
// (t1142): the act's session is gone, so the answer shows the client where it now stands. Shown the view of the session
// it left, the model read a client standing before the act it had made, and named a control that was not there.
describe("an act whose client came back on a new session before it was answered", () => {
  it("is answered with the view the client came back showing, not the last one of the session it left", async () => {
    const kiosk = busyKiosk();
    kiosk.client.sendView(busyScreen());
    const pay = idOn(await kiosk.open(), '"Pay"');
    kiosk.answers(() => {
      kiosk.client.comeBack();
      kiosk.client.sendView(busyScreen(PAID));
      return done();
    });
    const answer = await kiosk.run("kiosk.pay", { target: pay, amount: 12.5 });
    expect(String(answer.evidence.view)).toContain('"Paid"');
    expect(kiosk.client.commands).toHaveLength(1);
  }, SLOW);
});
