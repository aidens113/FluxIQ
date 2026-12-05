import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { LIVE_DEFAULT_MODEL } from "../live-guard.mjs";
import { runTask } from "../task-run.mjs";

function fakeStage(model, outcomes) {
  const directory = mkdtempSync(path.join(tmpdir(), "any-environment-task-run-"));
  let runStarts = 0;
  return {
    directory,
    world: "records",
    model,
    engine: { ask: async () => ({}) },
    client: { running: () => false, acts: () => [] },
    hearModelCalls: () => {},
    startProgram() {
      const outcome = outcomes[Math.min(runStarts, outcomes.length - 1)];
      runStarts += 1;
      return {
        next: async () => ({}),
        ask: async () => outcome,
        stop: async () => {}
      };
    },
    runsStarted: () => runStarts
  };
}

const FAKE_TASK = {
  name: "sample-task",
  node: { spec: { inputs: { properties: {} } } },
  inputs: () => ({}),
  oracle: () => ({ ok: true, reasons: [] })
};

test("LIVE_DEFAULT_MODEL is claude-haiku-5-5", () => {
  assert.equal(LIVE_DEFAULT_MODEL, "claude-haiku-5-5");
});

test("live mode stops remaining runs when run 1 status is not achieved", async (t) => {
  const stage = fakeStage("live", [{ status: "exhausted", path: "explored" }, { status: "achieved", path: "replayed" }]);
  t.after(() => rmSync(stage.directory, { recursive: true, force: true }));
  const watched = [];
  const reported = [];

  const rows = await runTask(stage, FAKE_TASK, {
    runs: 4,
    watch: (line) => watched.push(line),
    report: (row) => reported.push(row.run)
  });

  assert.equal(stage.runsStarted(), 1);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, "exhausted");
  assert.deepEqual(reported, ["1"]);
  assert.ok(watched.some((line) => line.includes("skipping remaining 3 run(s)")));
});

test("live mode continues all runs when run 1 ends achieved", async (t) => {
  const stage = fakeStage("live", [{ status: "achieved", path: "explored" }, { status: "achieved", path: "replayed" }]);
  t.after(() => rmSync(stage.directory, { recursive: true, force: true }));

  const rows = await runTask(stage, FAKE_TASK, { runs: 3 });
  assert.equal(stage.runsStarted(), 3);
  assert.equal(rows.length, 3);
});

test("simulated mode still executes every requested run even if run 1 fails", async (t) => {
  const stage = fakeStage("simulated", [{ status: "exhausted", path: "explored" }]);
  t.after(() => rmSync(stage.directory, { recursive: true, force: true }));

  const rows = await runTask(stage, FAKE_TASK, { runs: 3 });
  assert.equal(stage.runsStarted(), 3);
  assert.equal(rows.length, 3);
});
