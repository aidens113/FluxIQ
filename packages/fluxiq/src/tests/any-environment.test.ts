// @fluxiq-test-group real-sql
// The any-environment harness works (`scripts/any-environment/`): one small task of a made-up environment runs
// through its command line exactly as a person runs it. The harness starts the built `fluxiq dev`, a client process
// and a program process from the built packages, so this test is only as good as those builds, and it says so: when a
// package is not built from the source in the checkout the harness refuses in its own words, and this test fails
// with them. It never skips. A simulated model answers every request; no provider, no device, no money.

import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 600_000, hookTimeout: 60_000 });

const REPOSITORY_ROOT = fileURLToPath(new URL("../../../../", import.meta.url));
const RUN = path.join(REPOSITORY_ROOT, "scripts", "any-environment", "run.mjs");

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

type Row = { run: string; ok: boolean; status: string; path: string | null; calls: { total: number; kinds: Record<string, number> }; oracle: { ok: boolean; reasons: string[] }; acts: string[]; reasons: string[] };

/** Runs the harness's command line as a person does and answers its exit code and everything it printed. */
function harness(args: readonly string[], environment: NodeJS.ProcessEnv): Promise<{ code: number | null; said: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [RUN, ...args], { cwd: REPOSITORY_ROOT, env: environment, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    const said: string[] = [];
    child.stdout.on("data", (chunk: Buffer) => said.push(chunk.toString("utf8")));
    child.stderr.on("data", (chunk: Buffer) => said.push(chunk.toString("utf8")));
    child.once("error", reject);
    child.once("close", (code) => resolve({ code, said: said.join("") }));
  });
}

/** What the test runner adds to the environment of the process it runs tests in. */
const RUNNER_VARIABLES = ["NODE_ENV", "VITEST", "VITEST_WORKER_ID", "VITEST_POOL_ID", "VITEST_MODE", "TEST", "FLUXIQ_TEST_GROUP", "FLUXIQ_TEST_GROUPS"];

/**
 * The environment a person's shell has: without what the test runner added, since the harness asks the build cache
 * whether the packages are built from this source, and that answer depends on `NODE_ENV`. And without the model key,
 * so nothing here could reach a provider.
 */
function asAPersonRunsIt(): NodeJS.ProcessEnv {
  const environment = { ...process.env };
  for (const name of [...RUNNER_VARIABLES, "CLAUDE_API_KEY"]) delete environment[name];
  return environment;
}

describe("the any-environment harness", () => {
  it("explores a task on a made-up environment, then replays it with other inputs and no model call", async () => {
    const out = await mkdtemp(path.join(os.tmpdir(), "fluxiq-any-environment-"));
    cleanups.push(() => rm(out, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));

    const ran = await harness(["--world", "hub", "--task", "set-two", "--runs", "2", "--out", out], asAPersonRunsIt());

    // Everything the harness printed is the failure's message: a package that is not built says so here.
    expect(ran.code, ran.said).toBe(0);
    const rows = JSON.parse(await readFile(path.join(out, "rows.json"), "utf8")) as Row[];
    expect(rows.map((row) => ({ run: row.run, ok: row.ok, status: row.status, path: row.path, oracle: row.oracle.ok })), ran.said).toEqual([
      { run: "1", ok: true, status: "achieved", path: "explored", oracle: true },
      { run: "2", ok: true, status: "achieved", path: "replayed", oracle: true }
    ]);
    expect(rows[0]!.calls.kinds.decision, ran.said).toBeGreaterThan(0);
    expect(rows[1]!.calls.total, ran.said).toBe(0);
    // The replay typed the second run's inputs, not the ones it was learned with.
    expect(rows[0]!.acts).toEqual(['set(target="hall.target", value=21)', 'set(target="kitchen.brightness", value=40)']);
    expect(rows[1]!.acts).toEqual(['set(target="hall.target", value=18)', 'set(target="kitchen.brightness", value=65)']);
  });

  it("refuses a live run nobody says they are watching, and one without the key, before anything starts", async () => {
    const unwatched = await harness(["--world", "hub", "--model", "live"], asAPersonRunsIt());
    expect(unwatched.code, unwatched.said).toBe(2);
    expect(unwatched.said).toContain("--i-am-watching");

    const noKey = await harness(["--world", "hub", "--model", "live", "--i-am-watching"], asAPersonRunsIt());
    expect(noKey.code, noKey.said).toBe(2);
    expect(noKey.said).toContain("CLAUDE_API_KEY");
    expect(noKey.said).toContain("It is not set");
  });
});
