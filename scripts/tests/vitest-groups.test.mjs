import assert from "node:assert/strict";
import { test } from "node:test";
import path from "node:path";
import { colourStripper, parseVitestGroupsArgs, runVitestGroups } from "../vitest-groups.mjs";

function recorder(codes) {
  const calls = [];
  const run = async (call) => {
    calls.push(call);
    return codes[calls.length - 1] ?? 0;
  };
  return { calls, run };
}

test("runs every group in order, each with its own FLUXIQ_TEST_GROUP and the forwarded arguments", async () => {
  const { calls, run } = recorder([0, 0]);
  const code = await runVitestGroups({ groups: ["parallel", "real-sql"], args: ["src/a", "-t", "x"], cwd: "/pkg", env: { KEEP: "1" }, run, log: () => {}, discard: async () => {} });
  assert.equal(code, 0);
  assert.deepEqual(calls.map((call) => call.env.FLUXIQ_TEST_GROUP), ["parallel", "real-sql"]);
  // Each run is told every group the command runs, so the config can tell a one-group run from a covered one.
  assert.deepEqual(calls.map((call) => call.env.FLUXIQ_TEST_GROUPS), ["parallel,real-sql", "parallel,real-sql"]);
  for (const call of calls) {
    assert.deepEqual(call.args, ["run", "--passWithNoTests", "src/a", "-t", "x"]);
    assert.equal(call.cwd, "/pkg");
    assert.equal(call.env.KEEP, "1");
  }
});

test("still runs the later groups after one fails, and fails the whole run", async () => {
  const { calls, run } = recorder([1, 0]);
  const lines = [];
  const code = await runVitestGroups({ groups: ["parallel", "real-sql"], run, log: (line) => lines.push(line), discard: async () => {} });
  assert.equal(code, 1);
  assert.equal(calls.length, 2);
  assert.match(lines.at(-1), /failed: parallel \(exit 1, whole output in /u);
});

test("keeps a failing group's whole output, names it on the failed line, and deletes a passing group's", async () => {
  const { calls, run } = recorder([0, 1]);
  const lines = [];
  const discarded = [];
  await runVitestGroups({ groups: ["parallel", "real-sql"], cwd: "/pkg", run, log: (line) => lines.push(line), discard: async (file) => discarded.push(file), stamp: "S" });
  const folder = path.join("/pkg", "test-results", "vitest-groups");
  assert.deepEqual(calls.map((call) => call.output), [path.join(folder, "parallel-S.log"), path.join(folder, "real-sql-S.log")]);
  assert.deepEqual(discarded, [path.join(folder, "parallel-S.log")]);
  // The one line a filtered log keeps says where the whole output is.
  assert.equal(lines.at(-1), `[vitest-groups] failed: real-sql (exit 1, whole output in ${path.join(folder, "real-sql-S.log")})`);
});

test("strips colour codes, finishing one that a chunk boundary cut in two", () => {
  const strip = colourStripper();
  assert.equal(strip("\u001b[31mFAIL\u001b[39m a.test.ts \u001b"), "FAIL a.test.ts ");
  assert.equal(strip("[2m> expected\u001b["), "> expected");
  assert.equal(strip("0m done"), " done");
});

test("fails when only a later group fails", async () => {
  const { run } = recorder([0, 2]);
  assert.equal(await runVitestGroups({ groups: ["parallel", "real-sql"], run, log: () => {}, discard: async () => {} }), 1);
});

test("refuses to run without a group", async () => {
  await assert.rejects(runVitestGroups({ groups: [], run: async () => 0, log: () => {} }), /name at least one group/u);
});

test("splits --groups out of the command line and drops pnpm's separator", () => {
  assert.deepEqual(parseVitestGroupsArgs(["--groups=parallel,real-sql", "--", "src/x.test.ts", "--reporter=dot"]), {
    groups: ["parallel", "real-sql"],
    args: ["src/x.test.ts", "--reporter=dot"]
  });
});
