// node deploy/require-profile.mjs
//
// Runs before the server in the image's CMD and refuses to let it start unless
// the settings file Core reads (FLUXIQ_SETTINGS_FILE) names the self-hosted or
// service profile. Core reads `server.profile` only from that file, and an
// unset profile is `local`: the loopback admin account and no setup code,
// which a container reachable from a network must never run. The image's own
// file (deploy/fluxiq.settings.json) says self-hosted; an operator's file
// replaces it whole, so a file that forgets the profile, or names `local`,
// stops here instead of opening. Core still checks every value when it
// starts; this reads only the profile, and prints no other value from the file.

import { readFileSync } from "node:fs";

const PROFILES = ["self-hosted", "service"];
const file = process.env.FLUXIQ_SETTINGS_FILE?.trim();

function refuse(reason) {
  console.error(`FluxIQ will not start: ${reason} A container serves the self-hosted or service profile, set as server.profile in its settings file (docs/operations/self-hosting.md, "Settings Reference").`);
  process.exit(1);
}

if (!file) refuse("FLUXIQ_SETTINGS_FILE names no settings file.");
let parsed;
try {
  const text = readFileSync(file, "utf8");
  parsed = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
} catch (error) {
  refuse(`the settings file ${file} could not be read as JSON (${error.code ?? error.name}).`);
}

// The file's settings may be nested ({ "server": { "profile": ... } }) or
// named with dots ("server.profile"), as Core accepts; the last one written wins, as in Core.
let profile;
const walk = (node, prefix) => {
  for (const [name, value] of Object.entries(node)) {
    const path = prefix === "" ? name : `${prefix}.${name}`;
    if (path === "server.profile") profile = value;
    else if (typeof value === "object" && value !== null && !Array.isArray(value) && "server.profile".startsWith(`${path}.`)) walk(value, path);
  }
};
const settings = parsed?.settings;
if (typeof settings === "object" && settings !== null && !Array.isArray(settings)) walk(settings, "");

if (profile === undefined) refuse(`the settings file ${file} sets no server.profile, and an unset profile is local.`);
if (!PROFILES.includes(profile)) refuse(`the settings file ${file} sets server.profile to ${JSON.stringify(profile)}.`);
