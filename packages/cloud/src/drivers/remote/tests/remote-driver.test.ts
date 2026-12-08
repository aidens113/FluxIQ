import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { CloudConfigError, parseCloudConfig } from "../../../config/index.ts";
import { cloudStateStore } from "../../../state/index.ts";
import { createPlatformDriver } from "../../create-platform-driver.ts";
import { FakeDocker } from "../../local-docker/tests/fake-docker.ts";
import type { DriverContext } from "../../types.ts";
import { FakeSshHost } from "./fake-ssh-host.ts";

// The remote driver against a fake Linux host behind ssh: what crosses the
// wire (only ssh, with the configured key and known_hosts checked strictly,
// and no secret in any argument), the bundle placed there, images built here
// and loaded there, and up and down each safe to repeat.

const repositoryRoot = fileURLToPath(new URL("../../../../../../", import.meta.url)).replace(/\\/gu, "/");
const example = JSON.parse(readFileSync(new URL("../../../../examples/local.config.json", import.meta.url), "utf8")) as Record<string, unknown>;
const REMOTE = { host: "203.0.113.10", port: 2222, user: "fluxiq", identityFile: "keys/id_ed25519", knownHostsFile: "keys/known_hosts", dir: "/srv/fluxiq" };
const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function configFile(overrides: Record<string, unknown>) {
  const root = mkdtempSync(path.join(os.tmpdir(), "fluxiq-cloud-remote-"));
  roots.push(root);
  const file = path.join(root, "fluxiq-cloud.config.json");
  writeFileSync(file, JSON.stringify({ ...example, source: { root: repositoryRoot }, driver: "remote", remote: REMOTE, ...overrides }));
  return { root, file };
}

function setUp(overrides: Record<string, unknown> = {}) {
  const { root, file } = configFile(overrides);
  const config = parseCloudConfig(readFileSync(file, "utf8"), file);
  const probe = createPlatformDriver(config, { runner: { run: async () => ({ code: 0, stdout: "", stderr: "" }) }, log: () => undefined, sleep: async () => undefined, platform: "linux" }, "0.1.0").plan(config);
  const local = new FakeDocker({ coreImage: probe.coreImage, services: probe.services, pulledImages: probe.pulledImages });
  const remote = new FakeDocker({ coreImage: probe.coreImage, services: probe.services, pulledImages: probe.pulledImages });
  const host = new FakeSshHost(local, remote);
  const logs: string[] = [];
  const context: DriverContext = { runner: host, log: (line) => logs.push(line), sleep: async () => undefined, platform: "linux" };
  const driver = createPlatformDriver(config, context, "0.1.0");
  const plan = driver.plan(config);
  const state = async () => (await cloudStateStore.read(plan.stateFile)) ?? cloudStateStore.empty(plan);
  return { root, config, local, remote, host, driver, plan, state, logs };
}

const secretValues = (plan: ReturnType<typeof setUp>["plan"]) => plan.secrets.map((secret) => readFileSync(secret.file, "utf8").trim()).filter((value) => value.length >= 8);

describe("remote driver", () => {
  it("reaches the host only through the system ssh, with the configured key and known_hosts checked strictly", async () => {
    const { host, local, driver, plan, root } = setUp();
    await driver.up(plan, { build: false });
    expect(host.ssh.length).toBeGreaterThan(0);
    const slashed = (file: string) => path.join(root, file).replace(/\\/gu, "/");
    const knownHosts = slashed("keys/known_hosts");
    for (const call of host.ssh) {
      expect(call.args.slice(0, 7)).toEqual(["-T", "-i", slashed("keys/id_ed25519"), "-p", "2222", "-l", "fluxiq"]);
      expect(call.args).toEqual(expect.arrayContaining(["BatchMode=yes", "IdentitiesOnly=yes", "IdentityAgent=none", "StrictHostKeyChecking=yes", `UserKnownHostsFile="${knownHosts}"`, `GlobalKnownHostsFile="${knownHosts}"`, "UpdateHostKeys=no", "ForwardAgent=no"]));
      expect(call.args.join(" ")).not.toMatch(/StrictHostKeyChecking=(no|accept-new|off)|UserKnownHostsFile=\/dev\/null/u);
      expect(call.args.at(-2)).toBe("203.0.113.10");
    }
    // Compose runs on the host, never here; this machine only builds and saves images.
    expect(local.calls.some((call) => call.args[0] === "compose" && call.args.includes("up"))).toBe(false);
    expect(local.calls.map((call) => call.command).every((command) => command === "docker")).toBe(true);
  });

  it("never puts a secret in an argument, a variable, a log line or the state file: secrets travel on ssh's standard input", async () => {
    const { host, driver, plan, logs } = setUp();
    await driver.up(plan, { build: false });
    const secrets = secretValues(plan);
    expect(secrets.length).toBeGreaterThanOrEqual(4);
    const wire = host.ssh.map((call) => call.args.join("\n")).join("\n");
    const stateText = readFileSync(plan.stateFile, "utf8");
    for (const secret of secrets) {
      expect(wire).not.toContain(secret);
      expect(logs.join("\n")).not.toContain(secret);
      expect(stateText).not.toContain(secret);
    }
    const sync = host.ssh.find((call) => call.line.includes("'--volume' 'fluxiq-local_secrets:/secrets'"));
    expect(String(sync?.input ?? "")).toContain(secrets[0]);
    expect(host.files.size).toBeGreaterThan(0);
    for (const file of host.files) expect(file.startsWith("/srv/fluxiq")).toBe(true);
  });

  it("places the bundle in the configured folder, sends the images built here and runs Compose there without building", async () => {
    const { host, local, remote, driver, plan } = setUp();
    const state = await driver.up(plan, { build: false });
    expect(plan.composeDir).toBe("/srv/fluxiq/deploy");
    expect(state.composeDir).toBe("/srv/fluxiq/deploy");
    expect(host.files).toContain("/srv/fluxiq/deploy/compose/compose.env");
    expect(host.files).toContain("/srv/fluxiq/deploy/caddy/Caddyfile");
    expect(local.calls.some((call) => call.args[0] === "compose" && call.args.includes("build"))).toBe(true);
    expect(remote.calls.some((call) => call.args.includes("build"))).toBe(false);
    const up = remote.calls.find((call) => call.args[0] === "compose" && call.args.includes("up"));
    expect(up?.cwd).toBe("/srv/fluxiq/deploy");
    expect(up?.args).toEqual(expect.arrayContaining(["--wait", "--no-build"]));
    expect(remote.images.get(plan.coreImage)).toMatchObject({ "com.fluxiq.cloud.project": "fluxiq-local" });
    const load = host.ssh.find((call) => call.line.includes("'image' 'load'"));
    expect(load?.inputFile).toMatch(/\.image\.tar$/u);
    expect(existsSync(load?.inputFile ?? "")).toBe(false);
    expect(state.phase).toBe("up");
    expect(state.buildPulledImages).toEqual(["node:22-trixie-slim"]);
    expect(state.pulledImages).toEqual(["caddy:2.10-alpine", "axllent/mailpit:v1.33.1", "stripe/stripe-mock:v0.205.0"]);
  });

  it("is idempotent: a second up builds, sends and creates nothing, and sends an image again only when this machine's differs", async () => {
    const { host, local, remote, driver, plan } = setUp();
    const first = await driver.up(plan, { build: false });
    const before = JSON.stringify(remote.labelled("fluxiq-local"));
    const sshBefore = host.ssh.length;
    const localBefore = local.calls.length;
    const second = await driver.up(plan, { build: false });
    const again = host.ssh.slice(sshBefore).map((call) => call.line);
    expect(again.some((line) => line.includes("'load'") || line.includes("'create'"))).toBe(false);
    expect(local.calls.slice(localBefore).some((call) => call.args.includes("build") || call.args.includes("save"))).toBe(false);
    expect(JSON.stringify(remote.labelled("fluxiq-local"))).toBe(before);
    expect({ ...second, phase: "x" }).toEqual({ ...first, phase: "x" });

    local.imageIds.set(plan.coreImage, "sha256:rebuilt");
    await driver.up(plan, { build: false });
    expect(remote.imageIds.get(plan.coreImage)).toBe("sha256:rebuilt");
  });

  it("down removes only what is labelled with the project or recorded on the host, here only the images it sent and the base images it pulled, and the bundle; a second down removes nothing", async () => {
    const { host, local, remote, driver, plan, state } = setUp();
    remote.containers.set("someone-else", { labels: { "com.fluxiq.cloud.project": "another-project" }, image: "redis:7" });
    remote.volumes.set("user-data", {});
    remote.images.set("redis:7", {});
    remote.images.set("caddy:2.10-alpine", {});
    local.images.set("postgres:17", {});
    // The rehearsal host's own image carries the project's label on this machine, but this deployment never built or sent it.
    local.images.set("fluxiq-cloud/remote-host:fluxiq-local", { "com.fluxiq.cloud.project": "fluxiq-local" });
    await driver.up(plan, { build: false });
    const report = await driver.down(await state(), { keepData: false, keepImages: false });

    expect(remote.labelled("fluxiq-local")).toEqual({ containers: [], networks: [], volumes: [], images: [] });
    expect(local.labelled("fluxiq-local")).toEqual({ containers: [], networks: [], volumes: [], images: ["fluxiq-cloud/remote-host:fluxiq-local"] });
    expect([...remote.containers.keys()]).toEqual(["someone-else"]);
    expect([...remote.volumes.keys()]).toEqual(["user-data"]);
    expect([...remote.images.keys()].sort()).toEqual(["caddy:2.10-alpine", "redis:7"]);
    expect([...local.images.keys()]).toEqual(["postgres:17", "fluxiq-cloud/remote-host:fluxiq-local"]);
    expect([...host.files]).toEqual([]);
    expect(existsSync(plan.stateFile)).toBe(false);
    // On the host: the sent core image and the two sink images up pulled; here: the sent core image (the fake's build pulls no base image).
    expect(report.removed.images).toBe(4);

    const sshBefore = host.ssh.length;
    const again = await driver.down(await state(), { keepData: false, keepImages: false });
    expect(again.removed).toEqual({ containers: 0, networks: 0, volumes: 0, images: 0, files: 0 });
    expect(host.ssh.slice(sshBefore).some((call) => /'rm'|^rm /u.test(call.line))).toBe(false);
  });

  it("says plainly when the host cannot be reached, naming the known_hosts file, before creating anything", async () => {
    const { host, driver, plan, config } = setUp();
    host.reachable = false;
    await expect(driver.up(plan, { build: false })).rejects.toThrow(`that the host's key is in ${config.remote?.knownHostsFile}`);
    expect(existsSync(plan.stateFile)).toBe(false);
    expect(existsSync(plan.secrets[0]?.file ?? "")).toBe(false);
    const status = await driver.status(cloudStateStore.empty(plan));
    expect(status.engine).toBe("fluxiq@203.0.113.10:2222");
    expect(status.unreachable).toContain("ssh exited 255");
  });
});

describe("the remote section of the config", () => {
  const issues = (overrides: Record<string, unknown>) => {
    const { file } = configFile(overrides);
    try {
      parseCloudConfig(readFileSync(file, "utf8"), file);
      return [];
    } catch (error) {
      if (!(error instanceof CloudConfigError)) throw error;
      return error.issues.map((issue) => `${issue.path}: ${issue.message}`);
    }
  };

  it("is required with driver remote and refused with any other driver", () => {
    expect(issues({ remote: undefined })).toEqual([expect.stringContaining("remote: is required with driver \"remote\"")]);
    expect(issues({ driver: "local-docker" })).toEqual([expect.stringContaining("applies to driver \"remote\" only")]);
  });

  it("refuses a host, account, folder or port a shell or ssh could misread, and the unbuilt vm name", () => {
    expect(issues({ remote: { ...REMOTE, host: "-oProxyCommand=calc" } })).toContainEqual(expect.stringContaining("remote.host"));
    expect(issues({ remote: { ...REMOTE, host: "a;b" } })).toContainEqual(expect.stringContaining("remote.host"));
    expect(issues({ remote: { ...REMOTE, user: "-l" } })).toContainEqual(expect.stringContaining("remote.user"));
    expect(issues({ remote: { ...REMOTE, dir: "srv/fluxiq" } })).toContainEqual(expect.stringContaining("remote.dir"));
    expect(issues({ remote: { ...REMOTE, dir: "/srv/../etc" } })).toContainEqual(expect.stringContaining("remote.dir"));
    expect(issues({ remote: { ...REMOTE, port: 0 } })).toContainEqual(expect.stringContaining("remote.port"));
    expect(issues({ driver: "vm", remote: undefined })).toContainEqual(expect.stringContaining("driver"));
  });
});
