// The live status the pacer puts on each display (`ActivityDisplay.status`):
// the event's own kind in plain words, the person's wait, FluxIQ acting, when
// it began, and that it follows the detail's pace.

import { expect, test } from "vitest";

import type { ActivityDisplay, ClientGatewayActivity } from "../index.ts";
import { ACTIVITY_DETAIL_INTERVAL_MS, ActivityPacer } from "../pacer.ts";
import { FakeClock } from "./fake-clock.ts";
import { TEST_HOST_WORDS } from "./test-host-words.ts";

let sequence = 0;
function event(fields: Partial<ClientGatewayActivity> & Pick<ClientGatewayActivity, "phase" | "label">): ClientGatewayActivity {
  sequence += 1;
  return { activityId: "run:r1", sequence, subject: { kind: "run", id: "r1", projectId: "p" }, at: "2026-09-29T00:00:00.000Z", ...fields };
}

function harness() {
  const clock = new FakeClock(1_000);
  const shown: ActivityDisplay[] = [];
  const pacer = new ActivityPacer({ clock, hostWords: TEST_HOST_WORDS, onChange: (display) => shown.push(display) });
  return { clock, pacer, shown };
}

const WAITS: Array<[NonNullable<ClientGatewayActivity["status"]>, string]> = [
  [{ kind: "thinking", role: "next_step" }, "Thinking about the next step"],
  [{ kind: "thinking", role: "result_check" }, "Checking the result"],
  [{ kind: "thinking", role: "diagnosis" }, "Working out what went wrong"],
  [{ kind: "thinking", role: "repair" }, "Working out how to fix it"],
  [{ kind: "thinking", role: "plan_check" }, "Checking the proposed Flow"],
  [{ kind: "humanness" }, "Pausing like a person would (humanness setting)"],
  [{ kind: "page_loading" }, "Waiting for loading to finish"],
  [{ kind: "site_pace" }, "Slowing down: the service asked FluxIQ to wait"],
  [{ kind: "site_pace", text: "spacing page loads on this site" }, "Slowing down: spacing page loads on this site"],
  [{ kind: "page_loading", text: "Waiting for the new tab to load" }, "Waiting for the new tab to load"],
  [{ kind: "page_loading", text: " Waiting for the approved export to load. " }, "Waiting for the approved export to load"],
  [{ kind: "site_pace", text: "Slowing down: spacing steps on this site" }, "Slowing down: spacing steps on this site"],
  [{ kind: "retrying", text: "the page changed before the press" }, "Trying again: the page changed before the press"],
  [{ kind: "model_service" }, "Waiting for the AI service to answer"]
];

test.each(WAITS)("a %j status reads %s", (status, text) => {
  const h = harness();
  h.pacer.accept(event({ phase: "running", label: "Run started", status }));
  expect(h.pacer.display()?.status).toStrictEqual({ kind: status.kind, text, sinceMs: 1_000 });
});

test("a status carries the seconds Core knew", () => {
  const h = harness();
  h.pacer.accept(event({ phase: "running", label: "Run started", status: { kind: "retrying", seconds: 10 } }));
  expect(h.pacer.display()?.status).toMatchObject({ kind: "retrying", text: "Trying again", seconds: 10 });
});

test("an event with no status is FluxIQ acting, in the row's words", () => {
  const h = harness();
  h.pacer.accept(event({ phase: "running", label: "Run started" }));
  expect(h.pacer.display()?.status).toMatchObject({ kind: "acting", text: "Run started" });
});

test("a kind this client does not know is ignored", () => {
  const h = harness();
  h.pacer.accept(event({ phase: "running", label: "Run started", status: { kind: "from_the_future" } as unknown as NonNullable<ClientGatewayActivity["status"]> }));
  expect(h.pacer.display()?.status?.kind).toBe("acting");
});

test("sinceMs is kept while the same status continues and starts again when it changes", () => {
  const h = harness();
  h.pacer.accept(event({ phase: "running", label: "Run started", status: { kind: "page_loading" } }));
  h.clock.advance(5_000);
  h.pacer.accept(event({ phase: "running", label: "Run started", status: { kind: "page_loading" } }));
  expect(h.pacer.display()?.status?.sinceMs).toBe(1_000);
  h.clock.advance(1_000);
  h.pacer.accept(event({ phase: "running", label: "Run started", status: { kind: "humanness" } }));
  h.clock.advance(ACTIVITY_DETAIL_INTERVAL_MS);
  expect(h.pacer.display()?.status).toMatchObject({ kind: "humanness", sinceMs: 7_000 });
});

test("a status follows the detail's pace, but its time is true from when it began", () => {
  const h = harness();
  h.pacer.accept(event({ phase: "running", label: "Run started" }));
  h.clock.advance(100);
  h.pacer.accept(event({ phase: "running", label: "Run started", status: { kind: "page_loading" } }));
  expect(h.pacer.display()?.status?.kind, "held for its turn").toBe("acting");
  h.clock.advance(ACTIVITY_DETAIL_INTERVAL_MS);
  expect(h.pacer.display()?.status).toMatchObject({ kind: "page_loading", sinceMs: 1_100 });
});

test("a wait on the person shows at once, in the host's words, with or without a status", () => {
  const h = harness();
  h.pacer.accept(event({ phase: "running", label: "Run started" }));
  h.clock.advance(50);
  h.pacer.accept(event({ phase: "waiting_permission", label: "Run is waiting for an answer" }));
  expect(h.pacer.display()?.status).toMatchObject({ kind: "person", text: TEST_HOST_WORDS.answer, sinceMs: 1_050 });
  const g = harness();
  g.pacer.accept(event({ phase: "running", label: "Run started" }));
  g.clock.advance(50);
  g.pacer.accept(event({ phase: "running", label: "Waiting", status: { kind: "person" } }));
  expect(g.pacer.display()?.status).toMatchObject({ kind: "person", text: TEST_HOST_WORDS.answer });
});

test("the status is null once the work settles", () => {
  const h = harness();
  h.pacer.accept(event({ phase: "running", label: "Run started", status: { kind: "page_loading" } }));
  h.pacer.accept(event({ phase: "done", label: "Run finished", final: true }));
  expect(h.pacer.display()?.status).toBeNull();
});

test("a model thought still updates the status", () => {
  const h = harness();
  h.pacer.accept(event({ phase: "running", label: "Run started" }));
  h.clock.advance(ACTIVITY_DETAIL_INTERVAL_MS);
  h.pacer.accept(event({ phase: "thinking", label: "Deciding", detail: { kind: "thought", title: "Deciding the next step", status: "started" }, status: { kind: "thinking", role: "next_step" } }));
  h.clock.advance(ACTIVITY_DETAIL_INTERVAL_MS);
  expect(h.pacer.display()?.status).toMatchObject({ kind: "thinking", text: "Thinking about the next step" });
  h.pacer.accept(event({ phase: "thinking", label: "Deciding", detail: { kind: "thought", title: "Deciding the next step", status: "succeeded", text: "The list is on the next page" } }));
  h.clock.advance(ACTIVITY_DETAIL_INTERVAL_MS);
  expect(h.pacer.display()?.status?.kind).toBe("acting");
});
