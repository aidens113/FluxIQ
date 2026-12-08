// node --test deploy/docker/tests/require-profile.test.mjs
//
// The image's start guard (require-profile.mjs) and the settings file the
// image ships: a container serves the self-hosted or service profile only.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const GUARD = fileURLToPath(new URL("../require-profile.mjs", import.meta.url));
const IMAGE_SETTINGS = fileURLToPath(new URL("../fluxiq.settings.json", import.meta.url));
const DOCKERFILE = fileURLToPath(new URL("../Dockerfile", import.meta.url));

let dir;

before(async () => {
  dir = await mkdtemp(join(tmpdir(), "fluxiq-require-profile-"));
});

after(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** Runs the guard against a settings file holding `settings` (or none at all), and answers its exit code and stderr. */
async function guard(name, settings) {
  const file = join(dir, `${name}.json`);
  if (settings !== undefined) await writeFile(file, typeof settings === "string" ? settings : JSON.stringify({ version: 1, settings }));
  const run = spawnSync(process.execPath, [GUARD], { encoding: "utf8", env: { ...process.env, FLUXIQ_SETTINGS_FILE: file } });
  return { code: run.status, stderr: run.stderr };
}

describe("require-profile.mjs", () => {
  it("lets self-hosted and service start, nested or named with dots", async () => {
    assert.equal((await guard("self-hosted", { server: { profile: "self-hosted" } })).code, 0);
    assert.equal((await guard("service", { "server.profile": "service", budgetUsd: 1 })).code, 0);
    assert.equal((await guard("image", JSON.parse(await readFile(IMAGE_SETTINGS, "utf8")).settings)).code, 0);
  });

  it("refuses local, an unset profile, an unknown one, and a file it cannot read", async () => {
    const refusals = [
      await guard("local", { server: { profile: "local" } }),
      await guard("dotted-local", { server: { profile: "service" }, "server.profile": "local" }),
      await guard("unset", { server: { trustProxy: true } }),
      await guard("unknown", { server: { profile: "cloud" } }),
      await guard("not-json", "{ version: 1"),
      await guard("missing", undefined)
    ];
    for (const refusal of refusals) {
      assert.equal(refusal.code, 1);
      assert.match(refusal.stderr, /FluxIQ will not start/u);
    }
  });

  it("refuses when FLUXIQ_SETTINGS_FILE names nothing", () => {
    const run = spawnSync(process.execPath, [GUARD], { encoding: "utf8", env: { ...process.env, FLUXIQ_SETTINGS_FILE: "" } });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /names no settings file/u);
  });
});

describe("the image", () => {
  it("ships a self-hosted settings file, names it, and runs the guard before the server", async () => {
    const settings = JSON.parse(await readFile(IMAGE_SETTINGS, "utf8"));
    assert.equal(settings.version, 1);
    assert.equal(settings.settings.server.profile, "self-hosted");
    const dockerfile = await readFile(DOCKERFILE, "utf8");
    assert.match(dockerfile, /FLUXIQ_SETTINGS_FILE=\/app\/deploy\/fluxiq\.settings\.json/u);
    assert.match(dockerfile, /COPY deploy\/docker\/fluxiq\.settings\.json \.\/deploy\/fluxiq\.settings\.json/u);
    assert.match(dockerfile, /CMD \["sh", "-c", "node deploy\/require-profile\.mjs && exec node apps\/web\/server\.js"\]/u);
  });
});
