// node --test deploy/tests/server-settings.test.mjs
//
// Core reads its server settings only from its settings file
// (FLUXIQ_SETTINGS_FILE). The deploy files name that file and set none of
// the environment variables Core stopped reading, and Caddy's http-to-https
// redirect keeps the port the host publishes https on.

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const deploy = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const read = (path) => readFile(deploy(path), "utf8");

/** Environment names Core no longer reads: each is a server setting in the settings file now. */
const RETIRED = [
  "FLUXIQ_PROFILE", "FLUXIQ_TRUST_PROXY", "FLUXIQ_PUBLIC_ORIGIN", "FLUXIQ_SETUP_CODE_FILE",
  "FLUXIQ_CLIENT_GATEWAY_HOST", "FLUXIQ_CLIENT_GATEWAY_PORT", "FLUXIQ_CLIENT_GATEWAY_ALLOWED_ORIGINS",
  "FLUXIQ_PROVISIONING_ALLOWED_CIDRS", "FLUXIQ_SIGNUP", "FLUXIQ_EMAIL_SENDER", "FLUXIQ_EMAIL_FROM",
  "FLUXIQ_EMAIL_API_KEY_FILE", "FLUXIQ_PANEL_PRESET", "FLUXIQ_DRAIN_SECONDS", "FLUXIQ_LOG_FORMAT",
  "FLUXIQ_WORKSPACE_IDLE_MS", "FLUXIQ_WORKSPACE_CACHE_MAX", "FLUXIQ_LLM_STEP_LOG_DIR"
];

const FILES = [
  "docker/Dockerfile", "docker/smoke.sh", "compose/self-hosted.compose.yml", "compose/service.compose.yml",
  "env/self-hosted.env.example", "env/service.env.example", "caddy/Caddyfile.example"
];

describe("the deploy files", () => {
  it("set none of the environment variables Core stopped reading", async () => {
    for (const file of FILES) {
      const text = await read(file);
      for (const name of RETIRED) assert.doesNotMatch(text, new RegExp(`\\b${name}\\b`, "u"), `${file} still names ${name}`);
    }
  });

  it("mount each profile's settings file where FLUXIQ_SETTINGS_FILE says, and give Caddy the published https port", async () => {
    for (const profile of ["self-hosted", "service"]) {
      const compose = await read(`compose/${profile}.compose.yml`);
      assert.match(compose, /FLUXIQ_SETTINGS_FILE: \/run\/secrets\/fluxiq_settings/u);
      assert.match(compose, /secrets:\r?\n {6}- fluxiq_settings/u);
      assert.match(compose, new RegExp(`fluxiq_settings:\\r?\\n {4}file: \\$\\{FLUXIQ_SETTINGS_HOST_FILE:-\\.\\./env/${profile}\\.settings\\.json\\}`, "u"));
      assert.match(compose, /FLUXIQ_HTTPS_PORT: \$\{FLUXIQ_HTTPS_PORT:-443\}/u);
    }
  });

  it("ship settings examples that name their profile, and match the service network's defaults", async () => {
    const selfHosted = JSON.parse(await read("env/self-hosted.settings.example.json"));
    assert.equal(selfHosted.version, 1);
    assert.equal(selfHosted.settings.server.profile, "self-hosted");
    assert.equal(selfHosted.settings.server.trustProxy, true);
    const service = JSON.parse(await read("env/service.settings.example.json"));
    assert.equal(service.settings.server.profile, "service");
    const compose = await read("compose/service.compose.yml");
    assert.match(compose, /\$\{FLUXIQ_PROVISIONING_ADDRESS:-172\.31\.250\.10\}/u);
    assert.match(compose, /\$\{FLUXIQ_PROVISIONING_SUBNET:-172\.31\.250\.0\/24\}/u);
    assert.equal(service.settings.server.provisioning.listen, "172.31.250.10:4780");
    assert.deepEqual(service.settings.server.provisioning.allowedCidrs, ["172.31.250.0/24"]);
    assert.equal(service.settings.server.provisioning.tokenFile, "/run/secrets/provisioning_token");
  });

  it("redirect plain http to the site on its published https port, not always 443", async () => {
    const caddyfile = await read("caddy/Caddyfile.example");
    assert.match(caddyfile, /^http:\/\/\{\$FLUXIQ_SITE_ADDRESS\} \{\r?\n\tredir https:\/\/\{\$FLUXIQ_SITE_ADDRESS\}:\{\$FLUXIQ_HTTPS_PORT:443\}\{uri\} 308\r?\n\}\r?$/mu);
  });
});
