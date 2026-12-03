// Coverage of unit-history.ts: which events tell a unit's story, the order
// they are kept in, and that no count trims or evicts any of it (t1131).

import { expect, test } from "vitest";

import type { ClientGatewayActivity } from "../index.ts";
import { UnitHistory } from "../unit-history.ts";

type Detail = NonNullable<ClientGatewayActivity["detail"]>;

let sequence = 0;
function event(unit: string, detail?: Detail, fields: Partial<ClientGatewayActivity> = {}): ClientGatewayActivity {
  sequence += 1;
  return {
    activityId: `build:${unit}`,
    sequence,
    subject: { kind: "build", id: unit, projectId: "p" },
    phase: "exploring",
    label: "Working",
    at: "2026-09-30T12:00:00.000Z",
    ...(detail === undefined ? {} : { detail }),
    ...fields
  };
}

const titles = (history: UnitHistory) => history.events().map((kept) => kept.detail?.title ?? `(${kept.phase})`);

test("a unit's story: explained decisions, actions, checks, repairs, steps and its end; not status changes, unexplained decisions or bookkeeping", () => {
  const history = new UnitHistory();
  const kept = [
    history.accept(event("b", undefined)),
    history.accept(event("b", { kind: "thought", title: "Deciding the next step", status: "started" })),
    history.accept(event("b", { kind: "thought", title: "Clicking “Get a quote”", text: "The form is behind it.", status: "succeeded" })),
    history.accept(event("b", { kind: "tool", title: "Clicking “Get a quote”", ref: "core.run_node", status: "started" })),
    history.accept(event("b", { kind: "tool", title: "Using core.state_digest", ref: "core.state_digest", status: "succeeded" })),
    history.accept(event("b", { kind: "tool", title: "Clicking “Get a quote”", ref: "core.run_node", status: "succeeded" })),
    history.accept(event("b", { kind: "thought", title: "Fixing the click", text: "The button moved.", status: "succeeded" }, { phase: "repairing" })),
    history.accept(event("b", { kind: "check", title: "Completion check", text: "The quote form is open.", status: "succeeded" }, { phase: "verifying" })),
    history.accept(event("b", undefined, { phase: "done", final: true }))
  ];
  expect(kept).toStrictEqual([false, false, true, true, false, true, true, true, true]);
  expect(titles(history)).toStrictEqual(["Clicking “Get a quote”", "Clicking “Get a quote”", "Clicking “Get a quote”", "Fixing the click", "Completion check", "(done)"]);
});

test("every unit keeps every event, past the 500 per unit it once kept, in the order they came across units", () => {
  const history = new UnitHistory();
  for (let index = 1; index <= 600; index += 1) history.accept(event("a", { kind: "note", title: `a${index}` }));
  history.accept(event("r", { kind: "note", title: "r1" }));
  history.accept(event("a", { kind: "note", title: "a601" }));
  const shown = titles(history);
  expect(shown).toHaveLength(602);
  expect(shown.slice(0, 2)).toStrictEqual(["a1", "a2"]);
  expect(shown.slice(-2)).toStrictEqual(["r1", "a601"]);
});

test("no unit is dropped for newer ones, past the ten units it once kept, and the caller's copy is its own", () => {
  const history = new UnitHistory();
  for (let index = 1; index <= 12; index += 1) history.accept(event(`u${index}`, { kind: "note", title: `unit ${index}` }));
  expect(titles(history)).toHaveLength(12);
  expect(titles(history)[0]).toBe("unit 1");
  const copy = history.events();
  copy.pop();
  expect(history.events().length, "the caller's copy is its own").toBe(12);
});

// A model provider outage, as Core now tells it (live run `run-muq05kas-058193f0`):
// each unanswered request is said in words, and the build's own ending closes
// the story with Core's message. The bare "Deciding the next step" rows never show.
test("a provider outage: each unanswered request and the build's stop are in the story, the bare decision rows are not", () => {
  const history = new UnitHistory();
  const unanswered = { kind: "thought" as const, title: "Deciding the next step", status: "failed" as const, text: "The AI model provider did not answer this request. Asking it again; the build stops if it keeps not answering." };
  const kept = [
    history.accept(event("o", { kind: "thought", title: "Deciding the next step", status: "started" }, { phase: "thinking" })),
    history.accept(event("o", unanswered, { phase: "thinking", label: "The AI model provider did not answer" })),
    history.accept(event("o", { kind: "thought", title: "Deciding the next step", status: "started" }, { phase: "thinking" })),
    history.accept(event("o", unanswered, { phase: "thinking", label: "The AI model provider did not answer" })),
    history.accept(event("o", { kind: "step", title: "Build stopped: the AI model provider is not responding", status: "failed", text: "The build stopped because the AI model provider is not responding: 3 requests in a row got no answer." }, { phase: "failed", final: true }))
  ];
  expect(kept).toStrictEqual([false, true, false, true, true]);
  expect(history.events().at(-1)?.detail?.text).toBe("The build stopped because the AI model provider is not responding: 3 requests in a row got no answer.");
});

test("what the person asked the work is kept, though it is no row: the chat shows it as their message", () => {
  const history = new UnitHistory();
  expect(history.accept(event("q", undefined, { phase: "building", label: "Building the Flow", request: "Switch my store to Millbrook." }))).toBe(true);
  expect(history.accept(event("q", undefined, { phase: "building", label: "Building the Flow", request: "   " }))).toBe(false);
});

// A build with a project supervisor (automation-project-agents-plan, unit W2):
// every event of the build, its plan and the person's words are kept, whether it
// is still working or has ended, beside every run heard since.

const PLAN: Detail = {
  kind: "note",
  title: "Planned the work",
  project: { kind: "plan", parts: [{ id: "p1", words: "Find the cheapest kettle" }], subflows: [{ key: "search", name: "Search", purpose: "Find the kettle", parts: ["p1"] }] }
};
const run = (unit: string, title: string): ClientGatewayActivity =>
  event(unit, { kind: "step", title, status: "succeeded" }, { activityId: `run:${unit}`, subject: { kind: "run", id: unit, projectId: "p" } });

test("a 6,000-event build keeps every event, its plan card and the person's words, before and after it ends", () => {
  const history = new UnitHistory();
  history.accept(event("big", undefined, { request: "Find me the cheapest kettle." }));
  history.accept(event("big", PLAN));
  for (let index = 1; index <= 6_000; index += 1) history.accept(event("big", { kind: "note", title: `n${index}` }, { agent: { role: "builder", briefId: "b1" } }));
  expect(history.events().length, "every event of the build in progress").toBe(6_002);
  history.accept(event("big", undefined, { phase: "done", final: true }));
  const kept = history.events();
  expect(kept.length).toBe(6_003);
  expect(kept[0]!.request).toBe("Find me the cheapest kettle.");
  expect(kept[1]!.detail?.project?.kind).toBe("plan");
  expect(kept[2]!.detail?.title, "the oldest rows are kept too").toBe("n1");
  expect(kept.at(-1)?.final).toBe(true);
});

test("a build heard through several units keeps all of them beside every run, ended or not", () => {
  const history = new UnitHistory();
  const supervisor = (title: string, fields: Partial<ClientGatewayActivity> = {}) => event("b", { kind: "note", title }, { activityId: "build:b:supervisor", ...fields });
  const builder = (title: string, fields: Partial<ClientGatewayActivity> = {}) => event("b", { kind: "note", title }, { activityId: "build:b:builder", ...fields });
  for (const title of ["s1", "s2", "s3"]) history.accept(supervisor(title));
  for (const title of ["b1", "b2", "b3"]) history.accept(builder(title));
  history.accept(builder("b4", { final: true }));
  history.accept(run("x", "run x"));
  history.accept(supervisor("s4", { phase: "done", final: true }));
  expect(titles(history)).toStrictEqual(["s1", "s2", "s3", "b1", "b2", "b3", "b4", "run x", "s4"]);
});
