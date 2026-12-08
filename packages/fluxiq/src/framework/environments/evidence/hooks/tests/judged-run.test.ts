// @fluxiq-test-group real-sql
// What the judge of an environment's run is shown, through Core's real build
// engine (`../../../../tests/kiosk-fluxnode-lane.ts`): the view before the first
// lasting act and the view at the end, each act named by its control, and no gap;
// on the run that explores and on the one that replays the saved Flow.

import { afterEach, describe, expect, it, vi } from "vitest";
import type { JsonObject, JsonValue } from "../../../../../core/index.ts";
import type { AutomationStudioLlmTaskRequest } from "../../../../../runtime/llm/index.ts";
import { kioskAction, kioskComplete, kioskLane, kioskSpec, shownId, type KioskDecision } from "../../../../tests/kiosk-fluxnode-lane.ts";
import { TICKET_TRANSITIONS, ticketScreens } from "../../../../tests/kiosk-ticket-screens.ts";

vi.setConfig({ testTimeout: 300_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

const BUY_FERRY: readonly KioskDecision[] = [
  { kind: "tool_call", callId: "declare", toolId: "core.set_result_processing", input: { process: null, why: "The task buys a ticket and asks for no data." } },
  (request) => kioskAction("open-ferry", "tap", { target: shownId(request, "Night ferry") }),
  (request) => kioskAction("pay", "pay", { target: shownId(request, "Pay"), amount: 18 }, ["move_money"]),
  (request) => kioskAction("done", "tap", { target: shownId(request, "Done") }),
  kioskComplete("Bought one Night ferry ticket and went back to the ticket list.")
];

/** The result summary a judge was asked with. */
function summaryOf(request: AutomationStudioLlmTaskRequest): JsonObject {
  const found = held(request.context as unknown as JsonValue);
  if (found === undefined) throw new Error("the judge was shown no result summary");
  return found;
}

function held(value: JsonValue | undefined): JsonObject | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  if (!Array.isArray(value) && Object.hasOwn(value, "evidenceProjection")) return value;
  for (const inner of Object.values(value)) {
    const found = held(inner);
    if (found !== undefined) return found;
  }
  return undefined;
}

/** The view a judge's summary states for one side. */
const stated = (summary: JsonObject, side: "before" | "after"): string => String((((summary.witnesses as JsonObject)[side] as JsonObject).evidence as JsonObject).view);
/** The view the judge is shown at the end: endView's, which witnesses.after names rather than repeats when it is the same view (t1168). */
const ending = (summary: JsonObject): string => String((((summary.endView as JsonObject).view as JsonObject).evidence as JsonObject).view);
/** witnesses.after, when it is the end view, says so by name: nothing is missing, and the view is sent once. */
const afterIsEnd = (summary: JsonObject): void => {
  expect(((summary.witnesses as JsonObject).after as JsonObject).evidence).toEqual({ sameAs: "endView" });
};

describe("the judge of an environment's run", () => {
  it("is shown the view before the first lasting act and the view at the end, each act by its control, with nothing missing", async () => {
    const lane = await kioskLane(cleanups, { screens: ticketScreens(), on: TICKET_TRANSITIONS });
    const first = await lane.run({ spec: kioskSpec() }, { script: BUY_FERRY });
    expect(first.result).toMatchObject({ status: "achieved", verdict: { label: "confirmed", by: "judge" } });
    expect(first.asked).toHaveLength(6);

    const summary = summaryOf(first.judgeCalls[0]!);
    expect(summary.evidenceProjection).toEqual({ version: 1, missing: [] });
    expect(stated(summary, "before")).toBe('heading "Checkout"\ntext "Night ferry" value="18"\ngroup\n  button "Pay" · pay');
    // The view at the end is sent once, as endView; witnesses.after names it (t1168: a judge request carried every view
    // several times over, and a live task gets $0.25 for all its calls).
    expect(ending(summary)).toContain('text "Evening sailings leave late tonight"');
    afterIsEnd(summary);

    const entries = ((summary.trail as JsonObject).entries as JsonObject[]).filter((entry) => String(entry.did).startsWith("kiosk."));
    expect(entries.map(({ did, on }) => [did, on])).toEqual([["kiosk.tap", "Night ferry"], ["kiosk.pay", "Pay"], ["kiosk.tap", "Done"]]);
    for (const entry of entries) expect(entry.found).toMatchObject({ role: "action", evidence: { viewOmitted: true } });
    // The views its acts landed on, the receipt among them, and none the summary already states.
    const views = summary.pageViews as JsonObject;
    expect(JSON.stringify(views)).toContain("Night ferry paid");
    expect(Object.keys(views).filter((name) => name !== "note").every((name) => name.startsWith("trail."))).toBe(true);
    expect(JSON.stringify(summary)).not.toMatch(/r-(ticket|pay|done|price|receipt|list)/u);
    expect(JSON.stringify(summary)).not.toContain("screen/actions/pay");
  });

  it("is shown both views of a replayed run, which asks no decision, with the same one judge call", async () => {
    const lane = await kioskLane(cleanups, { screens: ticketScreens(), on: TICKET_TRANSITIONS });
    await lane.run({ spec: kioskSpec() }, { script: BUY_FERRY });
    const replayed = await lane.run({ name: "kiosk.night-ferry" });
    expect(replayed.result).toMatchObject({ status: "achieved", path: "replayed", verdict: { label: "confirmed", by: "judge" } });
    expect(replayed.asked).toHaveLength(1);

    const summary = summaryOf(replayed.judgeCalls[0]!);
    expect(summary.evidenceProjection).toEqual({ version: 1, missing: [] });
    // A replay's before is the view it starts on: the moved list, which it ends on too.
    expect(stated(summary, "before")).toContain('row "Night ferry" · tap');
    expect(ending(summary)).toContain('row "Night ferry" · tap');
    afterIsEnd(summary);
    const acts = ((summary.trail as JsonObject).entries as JsonObject[]).filter((entry) => String(entry.did).startsWith("kiosk."));
    expect(acts.map((entry) => entry.did)).toEqual(["kiosk.tap", "kiosk.pay", "kiosk.tap"]);
    for (const act of acts) expect(act.found).toMatchObject({ role: "action" });
  });
});
