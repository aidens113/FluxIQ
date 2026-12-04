// The permission gate, on its own: what a run permits, what it asks, and what
// a request may carry out to a person.
//
// Two properties are load-bearing and each is a mutation this file must catch:
// an absent permitted set never permits a consequence that cannot be taken back, and an
// action the run does not hold never proceeds without a request being raised.
//
// `REFUND` declares money and an edit, and since 2026-09-26 only the first is
// asked about. That is deliberate here: a request carries every class the action
// declared and asks about only the classes a person must answer for, and holding
// the two apart is most of what these rows check.

import { describe, expect, it } from "vitest";
import {
  AUTOMATION_STUDIO_ACTION_CONSEQUENCES,
  AutomationStudioActionDeclarationError,
  AutomationStudioActionPermissionGate,
  automationStudioActionPermissionDenied,
  parseAutomationStudioActionPermissionRequest,
  parseAutomationStudioPermittedConsequences,
  type AutomationStudioActionDeclaration
} from "../index.ts";

const REFUND: AutomationStudioActionDeclaration = { consequences: ["modify_existing", "move_money"], control: { name: "Refund line 1", kind: "button" }, verb: "press" };
const STEP = { kind: "exploration_step" as const, id: "demo.press", ref: "call.7" };

function gate(permittedConsequences?: readonly string[]) {
  const built = new AutomationStudioActionPermissionGate({
    permittedConsequences,
    stage: "authoring",
    instructionIds: ["instruction.refund"],
    now: () => 1_789_000_000_000,
    newRequestId: () => "permission-request:one"
  });
  built.observe({ kind: "llm_evidence_tool_execution", evidence: { controls: [{ handle: "c4", name: "Refund  line 1" }] }, effectApplied: false });
  return built;
}

describe("the action permission gate", () => {
  it("permits nothing it cannot take back when the permitted set says nothing, and asks instead", async () => {
    const run = gate(undefined);
    const verdict = await run.checkFor(STEP)(REFUND);

    expect(verdict).toEqual({ permitted: false, missing: ["move_money"], requestId: "permission-request:one" });
    expect(run.request).toEqual({
      schemaVersion: "automation-studio.action-permission-request.v1",
      requestId: "permission-request:one",
      requestedAtMs: 1_789_000_000_000,
      action: { kind: "exploration_step", id: "demo.press", ref: "call.7", verb: "press" },
      control: { name: "Refund line 1", kind: "button" },
      consequences: ["move_money", "modify_existing"],
      missing: ["move_money"],
      reason: { stage: "authoring", instructionIds: ["instruction.refund"] },
      authority: { granted: [], instructed: [] },
      sentence: "FluxIQ needs to press \"Refund line 1\"."
    });
    expect(run.raisedDuring("call.7")).toBe(true);
    expect(run.signal.aborted).toBe(true);
  });

  it("permits nothing it cannot take back on an empty permitted set either", async () => {
    expect((await gate([]).checkFor(STEP)(REFUND)).permitted).toBe(false);
  });

  it("names every missing class in one sentence, in Core's order", async () => {
    const run = gate([]);
    await run.checkFor(STEP)({ consequences: ["delete", "move_money"], control: { name: "Refund line 1", kind: "button" }, verb: "press" });

    expect(run.request?.missing).toEqual(["move_money", "delete"]);
    expect(run.request?.sentence).toBe("FluxIQ needs to press \"Refund line 1\".");
  });

  it("permits an action whose every consequence the run is permitted, and raises nothing", async () => {
    const run = gate(["move_money", "modify_existing"]);

    expect(await run.checkFor(STEP)(REFUND)).toEqual({ permitted: true });
    expect(run.request).toBeUndefined();
    expect(run.signal.aborted).toBe(false);
  });

  // Three classes, and three different reasons not to ask about one: the run is permitted
  // holds `delete`, nobody is asked about `modify_existing` any more, and
  // `move_money` is neither -- so it is the only thing the request carries.
  it("asks for exactly what the permitted set lacks, never what it already holds", async () => {
    const run = gate(["delete"]);
    const voidLine: AutomationStudioActionDeclaration = { consequences: ["move_money", "delete", "modify_existing"], control: { name: "Refund line 1", kind: "button" }, verb: "press" };

    expect(await run.checkFor(STEP)(voidLine)).toMatchObject({ permitted: false, missing: ["move_money"] });
    expect(run.request?.missing).toEqual(["move_money"]);
    expect(run.request?.consequences).toEqual(["move_money", "delete", "modify_existing"]);
  });

  it("never reads a class it does not recognise as permitted", async () => {
    const run = gate(["purchase", "refund", "*", "MOVE_MONEY"]);

    expect((await run.checkFor(STEP)({ consequences: ["move_money"], control: { name: "Refund line 1" }, verb: "press" })).permitted).toBe(false);
  });

  it("keeps the first request and still refuses what comes after it", async () => {
    const run = gate([]);
    await run.checkFor(STEP)(REFUND);
    const later = await run.checkFor({ kind: "flow_step", id: "demo.orders.press", ref: "main.s4" })({ consequences: ["delete"], control: { name: "Refund line 1" }, verb: "press" });

    expect(later).toEqual({ permitted: false, missing: ["delete"], requestId: "permission-request:one" });
    expect(run.request?.action.ref).toBe("call.7");
    expect(run.raisedDuring("main.s4")).toBe(false);
  });

  it("describes a Flow step as something FluxIQ needs to do each time this runs", async () => {
    const run = gate([]);
    await run.checkFor({ kind: "flow_step", id: "demo.orders.press", ref: "main.s3" })(REFUND);

    expect(run.request?.action).toEqual({ kind: "flow_step", id: "demo.orders.press", ref: "main.s3", verb: "press" });
    expect(run.request?.sentence).toBe("FluxIQ needs to press \"Refund line 1\" each time this runs.");
  });

  it("refuses a declaration it cannot read, and the action with it", async () => {
    const check = gate(["move_money"]).checkFor(STEP);
    const malformed: unknown[] = [
      undefined,
      // An empty list is a declaration -- "this acts and causes nothing
      // lasting" -- and is read, recorded and permitted. A missing key still is
      // not: saying nothing and saying none are different facts.
      { control: { name: "Refund" }, verb: "press" },
      { consequences: "none", control: { name: "Refund" }, verb: "press" },
      { consequences: ["purchase"], control: { name: "Refund" }, verb: "press" },
      { consequences: ["move_money"], control: { name: "" }, verb: "press" },
      { consequences: ["move_money"], control: { name: "Refund", kind: "<button>" }, verb: "press" },
      { consequences: ["move_money"], control: { name: "Refund" }, verb: "Press!" },
      { consequences: ["move_money"], control: { name: "Refund" }, verb: "press", extra: true },
      { consequences: ["move_money"], control: { name: "Refund" }, verb: "press", targets: [{ role: "to" }] },
      { consequences: ["move_money"], control: { name: "Refund" }, verb: "press", targets: {} },
      { consequences: ["move_money"], control: { name: "Refund" }, verb: "press", values: [{ name: "to", value: 4 }] }
    ];

    for (const declaration of malformed) {
      await expect(check(declaration as AutomationStudioActionDeclaration)).rejects.toThrow(AutomationStudioActionDeclarationError);
    }
  });
});

describe("an act on more than its first control", () => {
  const SEND = (to: string): AutomationStudioActionDeclaration => ({
    consequences: ["send_or_publish"], control: { name: "Outbox", kind: "button" }, verb: "send",
    targets: [{ role: "from", kind: "button", name: "Outbox" }, { role: "to", kind: "person", name: to }], values: [{ name: "text", value: "See you at nine" }, { name: "code", left: "private" }]
  });

  it("is asked about whole, and the request it carries is one the parser reads back", async () => {
    const run = gate([]);
    await run.checkFor(STEP)(SEND("Ada"));
    expect(run.request?.sentence).toBe('FluxIQ needs to send "Outbox" (from) and "Ada" (to) with text "See you at nine" and code (not shown here).');
    expect(parseAutomationStudioActionPermissionRequest(JSON.parse(JSON.stringify(run.request)))).toEqual(run.request);
  });

  it("is never asked about in part: a question too long for a person to be shown whole is refused", async () => {
    const run = gate([]);
    const many = Array.from({ length: 400 }, (_, at) => ({ role: `to.${at}`, kind: "person", name: `Person ${at} ${"of the crew ".repeat(4)}` }));
    await expect(run.checkFor(STEP)({ consequences: ["send_or_publish"], control: { name: "Outbox", kind: "button" }, verb: "send", targets: many })).rejects.toThrow(AutomationStudioActionDeclarationError);
    expect(run.request).toBeUndefined();
  });

  it("declined for one target is still asked about for another, and not again for the same", async () => {
    let next = 0;
    const run = new AutomationStudioActionPermissionGate({ stage: "authoring", endsOnRequest: false, newRequestId: () => `permission-request:${++next}` });
    expect(await run.checkFor(STEP)(SEND("Ada"))).toMatchObject({ permitted: false, requestId: "permission-request:1" });
    run.settle("declined");
    expect(await run.checkFor(STEP)(SEND("Ada"))).toMatchObject({ permitted: false, requestId: "permission-request:1", declined: true });
    const other = await run.checkFor(STEP)(SEND("Lin"));
    expect(other).toMatchObject({ permitted: false, requestId: "permission-request:2" });
    expect(run.request?.sentence).toContain('"Lin" (to)');
  });
});

describe("what a request may carry out to a person", () => {
  it("withholds a control name the model was never shown", async () => {
    const run = gate([]);
    await run.checkFor(STEP)({ consequences: ["delete"], control: { name: "#order-40100 > button.danger" }, verb: "press" });

    expect(run.request?.control.name).toBeNull();
    expect(run.request?.sentence).toContain("a control it cannot name here");
    expect(JSON.stringify(run.request)).not.toContain("danger");
  });

  it("withholds a name that carries markup even when it was shown", async () => {
    const run = new AutomationStudioActionPermissionGate({ stage: "recovery" });
    run.observe({ html: "<button>Delete</button>" });
    await run.checkFor(STEP)({ consequences: ["delete"], control: { name: "<button>Delete</button>" }, verb: "press" });

    expect(run.request?.control.name).toBeNull();
    expect(run.request?.reason).toEqual({ stage: "recovery", instructionIds: [] });
  });

  it("cuts a long shown name rather than carrying all of it", async () => {
    const long = `Refund ${"the walnut desk and its matching chair ".repeat(6)}`.trim();
    const run = new AutomationStudioActionPermissionGate({ stage: "authoring" });
    run.observe([long]);
    await run.checkFor(STEP)({ consequences: ["move_money"], control: { name: long }, verb: "press" });

    expect(run.request?.control.name?.length).toBeLessThanOrEqual(120);
    expect(run.request?.control.name?.endsWith("...")).toBe(true);
  });

  // t195-w19b #7: the gate stopped recording at its budget, so on a long build
  // "Place order", shown last, was asked about unnamed and the person said no.
  it("names a control shown after the budget was spent, by forgetting the oldest text instead", async () => {
    const run = new AutomationStudioActionPermissionGate({ stage: "authoring" });
    const filler = Array.from({ length: 40_001 }, (_, index) => `filler line ${String(index).padStart(6, "0")} `.padEnd(100, "x"));
    expect(filler.reduce((total, text) => total + text.length, 0)).toBeGreaterThan(4_000_000);
    run.observe(filler);
    run.observe({ controls: [{ handle: "c9", name: "Place order" }] });
    await run.checkFor(STEP)({ consequences: ["move_money"], control: { name: "Place order", kind: "button" }, verb: "press" });

    expect(run.request?.control.name).toBe("Place order");
  });

  it("counts a string shown again once, so a header on every page does not spend the budget", async () => {
    // Three million characters: twice over the budget if counted twice, once under it.
    const header = "Carden Falls Supercenter ".repeat(120_000);
    const place = { controls: [{ handle: "c9", name: "Place order" }] };
    // Shown after the header twice, and shown before it: either way the name is kept.
    for (const order of [[[header], [header], place], [place, [header], [header]]]) {
      const run = new AutomationStudioActionPermissionGate({ stage: "authoring" });
      for (const packet of order) run.observe(packet);
      await run.checkFor(STEP)({ consequences: ["move_money"], control: { name: "Place order", kind: "button" }, verb: "press" });

      expect(run.request?.control.name).toBe("Place order");
    }
  });

  it("round-trips through the strict parser, and the parser refuses a request it did not build", async () => {
    const run = gate([]);
    await run.checkFor(STEP)(REFUND);
    const request = run.request!;

    expect(parseAutomationStudioActionPermissionRequest(JSON.parse(JSON.stringify(request)))).toEqual(request);
    expect(parseAutomationStudioActionPermissionRequest({ ...request, extra: 1 })).toBeNull();
    expect(parseAutomationStudioActionPermissionRequest({ ...request, missing: ["delete"] })).toBeNull();
    expect(parseAutomationStudioActionPermissionRequest({ ...request, missing: [] })).toBeNull();
    expect(parseAutomationStudioActionPermissionRequest({ ...request, consequences: ["modify_existing", "move_money"] })).toBeNull();
    expect(parseAutomationStudioActionPermissionRequest({ ...request, control: { name: "<b>Refund</b>", kind: null } })).toBeNull();
    expect(parseAutomationStudioActionPermissionRequest({ ...request, action: { ...request.action, kind: "later" } })).toBeNull();
  });
});

// A person's no and nobody answering used to settle the same way: the first
// request stayed raised and refused everything after it with its own id. So a
// build told no about "Continue to checkout" could never ask about "Place
// order" (t195-w18). A no is now remembered for its question only.
describe("how a person's answer settles a request", () => {
  const CHECKOUT: AutomationStudioActionDeclaration = { consequences: ["move_money"], control: { name: "Continue to checkout", kind: "button" }, verb: "press" };
  const PLACE: AutomationStudioActionDeclaration = { consequences: ["move_money"], control: { name: "Place order", kind: "button" }, verb: "press" };

  function asking() {
    let next = 0;
    const built = new AutomationStudioActionPermissionGate({ stage: "authoring", endsOnRequest: false, newRequestId: () => `permission-request:${++next}` });
    built.observe({ controls: ["Continue to checkout", "Place order"] });
    return built;
  }

  it("asks about a different control after a decline, and a grant there permits it", async () => {
    const run = asking();
    expect(await run.checkFor(STEP)(CHECKOUT)).toEqual({ permitted: false, missing: ["move_money"], requestId: "permission-request:1" });
    run.settle("declined");

    const place = run.checkFor({ kind: "exploration_step", id: "demo.press", ref: "call.9" });
    expect(await place(PLACE)).toEqual({ permitted: false, missing: ["move_money"], requestId: "permission-request:2" });
    expect(run.request).toMatchObject({ requestId: "permission-request:2", control: { name: "Place order" } });
    run.settle("granted");

    expect(await place(PLACE)).toEqual({ permitted: true });
    expect(run.request).toBeUndefined();
  });

  it("refuses the declined question again unasked, with its own request, even after a grant of the same class elsewhere", async () => {
    const run = asking();
    await run.checkFor(STEP)(CHECKOUT);
    run.settle("declined");
    await run.checkFor({ kind: "exploration_step", id: "demo.press", ref: "call.9" })(PLACE);
    run.settle("granted");

    const again = await run.checkFor({ kind: "flow_step", id: "demo.press", ref: "main.s2" })(CHECKOUT);
    expect(again).toEqual({ permitted: false, missing: ["move_money"], requestId: "permission-request:1", declined: true });
    // The request the run now ends on is the one that refused it, not a new one.
    expect(run.request?.requestId).toBe("permission-request:1");
    expect(run.raisedDuring("call.7")).toBe(true);
  });

  // A decline is an answer, not a question still standing. Carried on, it ended
  // every later stalled round as that question and made a Flow that never
  // presses the control unapprovable; only a Flow step that needs it puts it back.
  it("carries a declined request only while a step of the Flow needs it", async () => {
    const run = asking();
    await run.checkFor(STEP)(CHECKOUT);
    run.settle("declined");
    expect(run.request).toBeUndefined();

    const explored = await run.checkFor({ kind: "exploration_step", id: "demo.press", ref: "call.8" })(CHECKOUT);
    expect(explored).toEqual({ permitted: false, missing: ["move_money"], requestId: "permission-request:1", declined: true });
    expect(run.request).toBeUndefined();

    await run.checkFor({ kind: "flow_step", id: "demo.press", ref: "main.s3" })(CHECKOUT);
    expect(run.request?.requestId).toBe("permission-request:1");
  });

  it("is a new question when the same control is asked about other classes", async () => {
    const run = asking();
    await run.checkFor(STEP)(CHECKOUT);
    run.settle("declined");

    const deleting = await run.checkFor(STEP)({ ...CHECKOUT, consequences: ["delete"] });
    expect(deleting).toEqual({ permitted: false, missing: ["delete"], requestId: "permission-request:2" });
    // And the money it was refused stays refused, with the request the person answered.
    run.settle("granted");
    expect(await run.checkFor(STEP)(CHECKOUT)).toEqual({ permitted: false, missing: ["move_money"], requestId: "permission-request:1", declined: true });
  });

  // t195-w19b #6: a control wrongly declared as money and declined is not a
  // dead end. Declared again as what it does, it goes through, and the press
  // that really moves money is a question of its own.
  it("lets a declined control through re-declared as nothing, and still asks about Place order", async () => {
    const run = asking();
    await run.checkFor(STEP)(CHECKOUT);
    run.settle("declined");

    expect(await run.checkFor({ kind: "exploration_step", id: "demo.press", ref: "call.8" })({ ...CHECKOUT, consequences: [] })).toEqual({ permitted: true });
    const place = run.checkFor({ kind: "exploration_step", id: "demo.press", ref: "call.9" });
    expect(await place(PLACE)).toEqual({ permitted: false, missing: ["move_money"], requestId: "permission-request:2" });
    expect(run.request?.control.name).toBe("Place order");
    run.settle("granted");
    expect(await place(PLACE)).toEqual({ permitted: true });
  });

  // t229: a decline stops being the run's request once answered, and a
  // recovery read only the request, so it went on to a repair after a deny.
  // The no stands until a grant replaces it, and trying the control again
  // makes it the last word once more.
  it("keeps a person's no standing until a grant replaces it", async () => {
    const run = asking();
    expect(run.standingDecline).toBeUndefined();
    await run.checkFor(STEP)(CHECKOUT);
    expect(run.standingDecline).toBeUndefined();
    run.settle("declined");
    expect(run.request).toBeUndefined();
    expect(run.standingDecline?.requestId).toBe("permission-request:1");

    const place = run.checkFor({ kind: "exploration_step", id: "demo.press", ref: "call.9" });
    await place(PLACE);
    expect(run.standingDecline?.requestId).toBe("permission-request:1");
    run.settle("granted");
    expect(run.standingDecline).toBeUndefined();

    await run.checkFor({ kind: "exploration_step", id: "demo.press", ref: "call.10" })(CHECKOUT);
    expect(run.standingDecline?.requestId).toBe("permission-request:1");
  });

  it("stands on no decline when nobody answered", async () => {
    const run = asking();
    await run.checkFor(STEP)(CHECKOUT);
    run.settle("unanswered");
    expect(run.standingDecline).toBeUndefined();
  });

  it("keeps a request nobody answered in force, so nothing after it is asked", async () => {
    const run = asking();
    await run.checkFor(STEP)(CHECKOUT);
    run.settle("unanswered");

    const later = await run.checkFor({ kind: "flow_step", id: "demo.press", ref: "main.s2" })(PLACE);
    expect(later).toEqual({ permitted: false, missing: ["move_money"], requestId: "permission-request:1" });
    expect(run.request?.requestId).toBe("permission-request:1");
  });

  // An answer the gate does not know is never a grant. Until 2026-10-01 any
  // word but `unanswered`, `refused` and `declined` fell through to the grant.
  it("grants nothing on an answer it does not know", async () => {
    const run = asking();
    await run.checkFor(STEP)(CHECKOUT);
    run.settle("refused" as unknown as "unanswered");

    expect(await run.checkFor(STEP)(CHECKOUT)).toEqual({ permitted: false, missing: ["move_money"], requestId: "permission-request:1" });
    expect(run.request?.requestId).toBe("permission-request:1");
  });
});

describe("the check an action gets with no run behind it", () => {
  it("permits nothing it cannot take back and names no request", async () => {
    expect(await automationStudioActionPermissionDenied(REFUND)).toEqual({ permitted: false, missing: ["move_money"], requestId: null });
    await expect(automationStudioActionPermissionDenied({} as AutomationStudioActionDeclaration)).rejects.toThrow(AutomationStudioActionDeclarationError);
  });
});

describe("the permission set a run carries", () => {
  it("is empty when absent, and in Core's order without repeats when given", async () => {
    expect(parseAutomationStudioPermittedConsequences(undefined)).toEqual([]);
    expect(parseAutomationStudioPermittedConsequences(["create_new", "move_money", "create_new"])).toEqual(["move_money", "create_new"]);
    expect(parseAutomationStudioPermittedConsequences([...AUTOMATION_STUDIO_ACTION_CONSEQUENCES].reverse())).toEqual([...AUTOMATION_STUDIO_ACTION_CONSEQUENCES]);
  });

  it("refuses the whole set when any class is unrecognised, rather than dropping it", async () => {
    expect(() => parseAutomationStudioPermittedConsequences(["move_money", "purchase"])).toThrow(/does not recognise/);
    expect(() => parseAutomationStudioPermittedConsequences("move_money")).toThrow(/list/);
    expect(() => parseAutomationStudioPermittedConsequences(null)).toThrow(/list/);
  });
});
