import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { parseCloudConfig, type CloudConfig } from "../../config/index.ts";
import { buildCloudPlan } from "../build-cloud-plan.ts";
import { VIEWER_SOCKET_INSERTION } from "../viewer-socket-insertion.ts";
import { writeBundle } from "../write-bundle.ts";

const examples = fileURLToPath(new URL("../../../examples/", import.meta.url));
const deployDir = fileURLToPath(new URL("../../../../../deploy", import.meta.url)).replace(/\\/gu, "/");
const local = parseCloudConfig(readFileSync(`${examples}local.config.json`, "utf8"), `${examples}local.config.json`);
const production = parseCloudConfig(readFileSync(`${examples}production.config.json`, "utf8"), "C:/laptop/production.config.json");
const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

async function render(config: CloudConfig): Promise<Record<string, string>> {
  const root = mkdtempSync(path.join(os.tmpdir(), "fluxiq-cloud-render-"));
  roots.push(root);
  const files = await writeBundle(buildCloudPlan(config, "0.1.0", deployDir), root);
  return Object.fromEntries(files.map((file) => [file, readFileSync(path.join(root, file), "utf8")]));
}

function envOf(text: string): Map<string, string> {
  return new Map(text.split("\n").filter((line) => line !== "" && !line.startsWith("#")).map((line) => {
    const at = line.indexOf("=");
    return [line.slice(0, at), line.slice(at + 1).replace(/^'(.*)'$/u, "$1")] as const;
  }));
}

/** deploy/'s Caddyfile as a bundle carries it: the viewer socket's block before the catch-all, unless the file has it already. */
function withViewerSocket(text: string): string {
  if (text.includes("/viewer/socket")) return text;
  const newline = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(/\r?\n/u);
  lines.splice(lines.findIndex((line) => line.trim() === "handle {"), 0, ...VIEWER_SOCKET_INSERTION.lines);
  return lines.join(newline);
}

/** Every key whose value differs, and each side's keys the other lacks. */
function envDiff(left: Map<string, string>, right: Map<string, string>) {
  return {
    changed: [...left.keys()].filter((key) => right.has(key) && right.get(key) !== left.get(key)),
    onlyLeft: [...left.keys()].filter((key) => !right.has(key)),
    onlyRight: [...right.keys()].filter((key) => !left.has(key))
  };
}

describe("writeBundle: local and production render the same files, differing only in config values", () => {
  it("copies deploy/ unchanged and differs only where the config differs", async () => {
    const [l, p] = [await render(local), await render(production)];

    // The file set: the sinks file exists only because the local config turns sinks on.
    expect(Object.keys(l).filter((file) => !(file in p))).toEqual(["compose/sinks.compose.yml"]);
    expect(Object.keys(p).filter((file) => !(file in l))).toEqual([]);

    // deploy/ is reused in both: Compose byte for byte, the Caddyfile with the viewer socket's block before the catch-all.
    for (const file of ["caddy/Caddyfile", "compose/service.compose.yml"]) expect(l[file]).toBe(p[file]);
    expect(l["caddy/Caddyfile"]).toBe(withViewerSocket(readFileSync(`${deployDir}/caddy/Caddyfile.example`, "utf8")));
    expect(l["compose/service.compose.yml"]).toBe(readFileSync(`${deployDir}/compose/service.compose.yml`, "utf8"));

    // The override is the same file for every config: its values come from compose.env.
    expect(p["compose/cloud.override.yml"]).toBe(l["compose/cloud.override.yml"]);

    // compose.env: values, each from the config.
    const [lc, pc] = [envOf(l["compose/compose.env"] ?? ""), envOf(p["compose/compose.env"] ?? "")];
    expect(envDiff(lc, pc)).toEqual({
      changed: ["FLUXIQ_CLOUD_PROJECT", "FLUXIQ_BUILD_CONTEXT", "FLUXIQ_PROVISIONING_NETWORK"],
      onlyLeft: ["MAILPIT_IMAGE", "MAILPIT_UI_PORT", "STRIPE_MOCK_IMAGE"],
      onlyRight: []
    });
    for (const [config, env] of [[local, lc], [production, pc]] as const) {
      expect(env.get("FLUXIQ_CLOUD_PROJECT")).toBe(config.project);
      expect(env.get("FLUXIQ_BUILD_CONTEXT")).toBe(config.sourceRoot);
      expect(env.get("FLUXIQ_PROVISIONING_NETWORK")).toBe(`${config.project}_provisioning`);
    }
    expect([lc.get("MAILPIT_IMAGE"), lc.get("MAILPIT_UI_PORT"), lc.get("STRIPE_MOCK_IMAGE")]).toEqual([local.images.mailpit, String(local.sinks.mailUiPort), local.images.stripeMock]);

    // service.env: values, each from the config.
    const [ls, ps] = [envOf(l["env/service.env"] ?? ""), envOf(p["env/service.env"] ?? "")];
    expect(envDiff(ls, ps)).toEqual({
      changed: ["FLUXIQ_INSTANCE_ID", "FLUXIQ_SITE_ADDRESS", "ACME_EMAIL", "FLUXIQ_SITE_TLS", "FLUXIQ_INSTANCE_NAME"],
      onlyLeft: [],
      onlyRight: ["FLUXIQ_SIGN_UP_URL"]
    });
    for (const [config, env] of [[local, ls], [production, ps]] as const) {
      expect(env.get("FLUXIQ_SETTINGS_FILE")).toBe("/run/secrets/fluxiq_settings");
      expect(env.get("FLUXIQ_SITE_ADDRESS")).toBe(config.domain);
      expect(env.get("FLUXIQ_INSTANCE_ID")).toBe(config.instance.id);
      expect(env.get("FLUXIQ_INSTANCE_NAME")).toBe(config.instance.name);
      expect(env.get("ACME_EMAIL")).toBe(config.tls.email);
      expect(env.get("FLUXIQ_SITE_TLS")).toBe(config.tls.mode === "internal" ? "tls internal" : `tls ${config.tls.email}`);
      expect(env.get("FLUXIQ_COMMERCE_CONFIG_FILE")).toBe("/run/secrets/commerce_config");
      expect(env.has("FLUXIQ_STRIPE_API_BASE") || env.has("FLUXIQ_STRIPE_SECRET_KEY_FILE")).toBe(false);
    }
    expect(ps.get("FLUXIQ_SIGN_UP_URL")).toBe(production.signUpUrl);

    // fluxiq.settings.json: Core's server settings, the same keys but for the production relay's sign-in, each from the config.
    const [lserver, pserver] = [l, p].map((files) => (JSON.parse(files["env/fluxiq.settings.json"] ?? "{}") as { settings: { server: Record<string, Record<string, unknown> | unknown> } }).settings.server);
    for (const [config, server] of [[local, lserver], [production, pserver]] as const) {
      expect(server).toMatchObject({ profile: "service", publicOrigin: `https://${config.domain}`, email: { sender: config.email.smtp, from: config.email.from } });
    }
    expect(pserver?.["email"]).toMatchObject({ smtpUsername: production.email.username, smtpPasswordFile: "/run/secrets/email_smtp_password" });
    expect(lserver?.["email"]).not.toHaveProperty("smtpUsername");

    // commerce.json: the same keys; only the sink's API base differs (stripe-mock locally, Stripe's own, so absent, in production), and the plan's region.
    const [lj, pj] = [JSON.parse(l["env/commerce.json"] ?? "{}") as Record<string, unknown>, JSON.parse(p["env/commerce.json"] ?? "{}") as Record<string, unknown>];
    expect(Object.keys(lj).filter((key) => !(key in pj))).toEqual(["apiBaseUrl"]);
    expect(Object.keys(pj).filter((key) => !(key in lj))).toEqual([]);
    expect(Object.keys(lj).filter((key) => key in pj && JSON.stringify(lj[key]) !== JSON.stringify(pj[key]))).toEqual(["plans"]);
    expect(l["env/commerce.json"]).toBe(JSON.stringify(lj, null, 2) + "\n");

    // deployment.json: the same keys; the values that differ are the project's, the profile's, the origin's and the paths'.
    const [ld, pd] = [JSON.parse(l["deployment.json"] ?? "{}") as Record<string, unknown>, JSON.parse(p["deployment.json"] ?? "{}") as Record<string, unknown>];
    expect(Object.keys(ld)).toEqual(Object.keys(pd));
    expect(Object.keys(ld).filter((key) => JSON.stringify(ld[key]) !== JSON.stringify(pd[key]))).toEqual(["project", "profile", "publicOrigin", "label", "composeFiles", "secretsVolume", "secrets", "upCommand"]);
  });

  it("replaces an earlier bundle but never empties a folder that holds something else", async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "fluxiq-cloud-render-"));
    roots.push(root);
    const plan = buildCloudPlan(local, "0.1.0", deployDir);
    await writeBundle(plan, root);
    writeFileSync(path.join(root, "stale.txt"), "left by an earlier render");
    await writeBundle(plan, root);
    expect(readdirSync(root)).not.toContain("stale.txt");
    const other = path.join(root, "..", `${path.basename(root)}-other`);
    roots.push(other);
    mkdirSync(other);
    writeFileSync(path.join(other, "precious.txt"), "someone's file");
    await expect(writeBundle(plan, other)).rejects.toThrow("not empty");
    expect(readdirSync(other)).toEqual(["precious.txt"]);
  });

  it("rehearses ACME against the Pebble sink: Caddy's global options name it, the site's name reaches Caddy on the edge network, and the viewer socket stays before the catch-all", async () => {
    const acme: CloudConfig = { ...local, domain: "app.fluxiq.test", tls: { mode: "acme", email: "operator@fluxiq.test", trustLocalCa: false }, sinks: { ...local.sinks, acme: true } };
    const files = await render(acme);
    const caddyfile = files["caddy/Caddyfile"] ?? "";
    const lines = caddyfile.split(/\r?\n/u).map((line) => line.trim());
    expect(lines.slice(lines.indexOf("email {$ACME_EMAIL}"), lines.indexOf("email {$ACME_EMAIL}") + 3)).toEqual(["email {$ACME_EMAIL}", "acme_ca {$FLUXIQ_ACME_CA}", "acme_ca_root {$FLUXIQ_ACME_CA_ROOT}"]);
    expect(lines.findIndex((line) => line.startsWith("handle /api/platform/v1/environments/*/viewer/socket"))).toBeLessThan(lines.indexOf("handle {"));
    expect(caddyfile).toContain("reverse_proxy fluxiq:4779");
    const env = envOf(files["env/service.env"] ?? "");
    expect([env.get("FLUXIQ_ACME_CA"), env.get("FLUXIQ_ACME_CA_ROOT"), env.get("FLUXIQ_SITE_TLS")]).toEqual(["https://pebble:14000/dir", "/etc/caddy/pebble/pebble.minica.pem", "tls operator@fluxiq.test"]);
    const composeEnv = envOf(files["compose/compose.env"] ?? "");
    expect([composeEnv.get("PEBBLE_IMAGE"), composeEnv.get("FLUXIQ_SITE_ADDRESS")]).toEqual([acme.images.pebble, "app.fluxiq.test"]);
    const sinks = files["compose/sinks.compose.yml"] ?? "";
    expect(sinks).toContain("${PEBBLE_IMAGE}");
    expect(sinks).toContain("pebble-certs:/etc/caddy/pebble:ro");
    expect(sinks).toContain("${FLUXIQ_SITE_ADDRESS}");
    expect(sinks).not.toMatch(/14000:|15000:|4779:/u);
    expect(JSON.parse(files["acme/pebble-config.json"] ?? "{}")).toMatchObject({ pebble: { httpPort: 80, tlsPort: 443 } });
  });

  it("adds a chosen Compose fragment from deploy/compose after the override, so a later fragment is one line in the table", async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "fluxiq-cloud-render-"));
    roots.push(root);
    const deploy = path.join(root, "deploy");
    for (const file of ["caddy/Caddyfile.example", "compose/service.compose.yml"]) {
      mkdirSync(path.dirname(path.join(deploy, file)), { recursive: true });
      writeFileSync(path.join(deploy, file), readFileSync(`${deployDir}/${file}`));
    }
    writeFileSync(path.join(deploy, "compose", "data-mirror.compose.yml"), "services: {}\n");
    const fragments = [{ file: "data-mirror.compose.yml", when: () => true }, { file: "never.compose.yml", when: () => false }];
    const plan = buildCloudPlan(local, "0.1.0", deploy.replace(/\\/gu, "/"), fragments);
    expect(plan.composeFiles).toEqual(["compose/service.compose.yml", "compose/cloud.override.yml", "compose/data-mirror.compose.yml", "compose/sinks.compose.yml"]);
    const files = await writeBundle(plan, path.join(root, "out"));
    expect(files).toContain("compose/data-mirror.compose.yml");
    expect(files).not.toContain("compose/never.compose.yml");
  });

  it("names a missing deploy/ file instead of writing a partial bundle", async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "fluxiq-cloud-render-"));
    roots.push(root);
    await expect(writeBundle(buildCloudPlan(local, "0.1.0", `${root}/no-deploy`), path.join(root, "out"))).rejects.toThrow("no-deploy/caddy/Caddyfile.example is missing");
  });
});
