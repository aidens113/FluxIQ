// The work header's live status line: each kind's words, the ellipsis on a wait,
// the time after two seconds, "of Ns" when the wait's length is known, and the
// fallback to the plain detail line when the display has no status.

import assert from "node:assert/strict";
import { test } from "vitest";
import type { ActivityDisplay, ActivityStatusKind } from "fluxiq/ui";
import { statusLineText } from "../status-line.ts";
import { workHeaderModel } from "../work-header-model.ts";

const display = (status: ActivityDisplay["status"] | undefined, fields: Partial<ActivityDisplay> = {}): ActivityDisplay => ({ activityId: "run:r1", subjectKind: "run", phase: "running",
  headline: "Running your Flow", detail: "Opening the results page", step: { index: 3, count: 7 }, working: true, outcome: null, sequence: 3, ...(status === undefined ? {} : { status }), ...fields });
const SINCE = 10_000;
const line = (kind: ActivityStatusKind, text: string, at: number, seconds?: number) => {
  const model = workHeaderModel({ display: display({ kind, text, sinceMs: SINCE, ...(seconds === undefined ? {} : { seconds }) }), sending: false })!;
  return model.status === null ? model.now : statusLineText(model.status, SINCE + at);
};

const WAITS: Array<[ActivityStatusKind, string]> = [
  ["thinking", "Thinking about the next step"],
  ["thinking", "Checking the result"],
  ["thinking", "Working out what went wrong"],
  ["thinking", "Working out how to fix it"],
  ["thinking", "Checking the proposed Flow"],
  ["humanness", "Pausing like a person would (humanness setting)"],
  ["page_loading", "Waiting for the page to finish loading"],
  ["site_pace", "Slowing down: spacing page loads on this site"],
  ["retrying", "Trying again: the page changed before the press"],
  ["model_service", "Waiting for the AI service to answer"],
  ["person", "Waiting for you: answer in the panel"]
];

for (const [kind, text] of WAITS) {
  test(`a ${kind} wait reads "${text}" with an ellipsis, and its time only after 2 s`, () => {
    assert.equal(line(kind, text, 0), `Step 3 of 7 · ${text}…`);
    assert.equal(line(kind, text, 1_900), `Step 3 of 7 · ${text}…`);
    assert.equal(line(kind, text, 4_200), `Step 3 of 7 · ${text}… 4s`);
  });
}

test("a wait whose length Core knew reads '3s of 10s'", () => {
  assert.equal(line("page_loading", "Waiting for the page to finish loading", 3_000, 10), "Step 3 of 7 · Waiting for the page to finish loading… 3s of 10s");
  assert.equal(line("page_loading", "Waiting for the page to finish loading", 1_000, 10), "Step 3 of 7 · Waiting for the page to finish loading…", "no time before 2 s");
});

test("an act has no ellipsis and shows ' · 4s' after 2 s", () => {
  assert.equal(line("acting", "Pressing “Next page”", 500), "Step 3 of 7 · Pressing “Next page”");
  assert.equal(line("acting", "Pressing “Next page”", 4_000), "Step 3 of 7 · Pressing “Next page” · 4s");
});

test("the starting status has no ellipsis and no timer", () => {
  assert.equal(line("starting", "Starting…", 9_000), "Step 3 of 7 · Starting…");
});

test("a build has no step before its status", () => {
  const model = workHeaderModel({ display: display({ kind: "thinking", text: "Thinking about the next step", sinceMs: SINCE }, { subjectKind: "build", step: null }), sending: false })!;
  assert.equal(statusLineText(model.status!, SINCE + 4_000), "Thinking about the next step… 4s");
});

test("without a status the line is today's detail line, and a null status does the same", () => {
  for (const status of [undefined, null]) {
    const model = workHeaderModel({ display: display(status), sending: false })!;
    assert.equal(model.status, null);
    assert.equal(model.now, "Step 3 of 7 · Opening the results page");
  }
});
