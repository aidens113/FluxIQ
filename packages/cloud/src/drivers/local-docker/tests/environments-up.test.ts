import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { CloudConfigError, parseCloudConfig } from "../../../config/index.ts";
import { createPlatformDriver } from "../../create-platform-driver.ts";
import type { DriverContext } from "../../types.ts";
import { FakeDocker } from "./fake-docker.ts";

// A rehearsal with dedicated browsers: the config's rules, the plan (Core
// gets the engine socket in its group and the docker driver's settings), and
// `up` running the config's prepare commands in the extension checkout, then
// building the labelled runner image and handing Core the local root its
// runners trust.

const repositoryRoot = fileURLToPath(new URL("../../../../../../", import.meta.url)).replace(/\\/gu, "/");
const example = JSON.parse(readFileSync(new URL("../../../../examples/local-environments.config.json", import.meta.url), "utf8")) as Record<string, unknown>;
const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

const PREPARE = [["pnpm", "--filter", "@example/extension", "build"], ["pnpm", "--filter", "@example/runner", "build"]];

function setUp(overrides: Record<string, unknown> = {}, prepare: string[][] = PREPARE) {
  const root = mkdtempSync(path.join(os.tmpdir(), "fluxiq-cloud-environments-"));
  roots.push(root);
  const context = path.join(root, "extension");
  mkdirSync(path.join(context, "deploy", "runner"), { recursive: true });
  writeFileSync(path.join(context, "deploy", "runner", "Dockerfile"), "ARG NODE_IMAGE=node:22-trixie-slim\nFROM ${NODE_IMAGE}\n");
  const file = path.join(root, "fluxiq-cloud.config.json");
  writeFileSync(file, JSON.stringify({ ...example, source: { root: repositoryRoot }, environments: { runner: { context, prepare } }, ...overrides }));
  const config = parseCloudConfig(readFileSync(file, "utf8"), file);
  const probe = createPlatformDriver(config, { runner: { run: async () => ({ code: 0, stdout: "", stderr: "" }) }, log: () => undefined, sleep: async () => undefined, platform: "win32" }, "0.1.0").plan(config);
  const docker = new FakeDocker({ coreImage: probe.coreImage, services: probe.services, pulledImages: probe.pulledImages });
  const driverContext: DriverContext = { runner: docker, log: () => undefined, sleep: async () => undefined, platform: "win32" };
  const driver = createPlatformDriver(config, driverContext, "0.1.0");
  return { config, docker, driver, plan: driver.plan(config), context: context.replace(/\\/gu, "/") };
}

const text = (plan: ReturnType<typeof setUp>["plan"], file: string) => {
  const entry = plan.files[file];
  if (entry === undefined || !("content" in entry)) throw new Error(`${file} is not rendered`);
  return entry.content;
};
/** The server section of the plan's rendered fluxiq.settings.json. */
const server = (plan: ReturnType<typeof setUp>["plan"]) => (JSON.parse(text(plan, "env/fluxiq.settings.json")) as { settings: { server: Record<string, unknown> } }).settings.server;

describe("dedicated browsers on a local rehearsal", () => {
  it("gives Core the engine's socket in its group and the docker driver's settings, and plans the runner image", () => {
    const { plan } = setUp();
    expect(plan.environments).toMatchObject({ image: "fluxiq-cloud/runner:0.1.0", dockerfile: "deploy/runner/Dockerfile", authoritySecret: "runner_authority", prepare: PREPARE });
    const override = text(plan, "compose/cloud.override.yml");
    expect(override).toContain("/var/run/docker.sock:/var/run/docker.sock");
    expect(override).toContain("${FLUXIQ_DOCKER_SOCKET_GROUP}");
    expect(text(plan, "compose/compose.env")).toContain("FLUXIQ_DOCKER_SOCKET_GROUP=0");
    expect(server(plan)["environments"]).toEqual({
      driver: "docker",
      clientDomain: "web-automation",
      docker: { project: "fluxiq-local", image: "fluxiq-cloud/runner:0.1.0", network: "fluxiq-local_runners" },
      runner: { memory: "1g", cpus: "1", pids: 512, resolveTo: "host.docker.internal", authorityFile: "/run/secrets/runner_authority" }
    });
    expect(text(plan, "env/service.env")).not.toContain("FLUXIQ_ENVIRONMENT_");
    expect(JSON.parse(text(plan, "env/commerce.json"))).toMatchObject({ provider: "fake" });
  });

  it("gives Core no socket when the deployment has no dedicated browsers", () => {
    const { plan } = setUp({ environments: undefined });
    expect(plan.environments).toBeNull();
    expect(text(plan, "compose/cloud.override.yml")).not.toContain("docker.sock");
    expect(server(plan)).not.toHaveProperty("environments");
  });

  it("refuses dedicated browsers on a service in production and without a plan that sells one, and allows them on a self-hosted server", () => {
    const issues = (overrides: Record<string, unknown>) => {
      try {
        setUp(overrides);
        return [];
      } catch (error) {
        if (!(error instanceof CloudConfigError)) throw error;
        return error.issues.filter((issue) => issue.path === "environments").map((issue) => issue.message);
      }
    };
    expect(issues({ billing: { ...(example.billing as object), plans: { shared: { priceId: "price_shared", grants: [{ key: "cloud.shared", allocation: "shared", capabilities: ["execute"], regions: ["local"] }] } } } })).toEqual([expect.stringContaining("needs billing with a plan that grants a dedicated browser")]);
    expect(issues({ profile: "production" })).toContainEqual(expect.stringContaining("runs on a service only in a rehearsal"));
    expect(issues({ mode: "self-hosted", billing: undefined, payments: undefined, provisioning: undefined, signup: undefined, sinks: { mail: true } })).toEqual([]);
  });

  it("plans a self-hosted server's dedicated browsers: the socket, the runner image and the docker driver's settings, with no billing", () => {
    const { plan } = setUp({ mode: "self-hosted", billing: undefined, payments: undefined, provisioning: undefined, signup: undefined, sinks: { mail: true } });
    expect(plan.environments).toMatchObject({ image: "fluxiq-cloud/runner:0.1.0" });
    expect(text(plan, "compose/cloud.override.yml")).toContain("/var/run/docker.sock:/var/run/docker.sock");
    expect(server(plan)).toMatchObject({ profile: "self-hosted", environments: { driver: "docker", docker: { image: "fluxiq-cloud/runner:0.1.0" } } });
    expect(plan.files["env/commerce.json"]).toBeUndefined();
  });

  it("builds the runner image labelled for the project and hands Core the local root its runners trust", async () => {
    const { docker, driver, plan } = setUp();
    await driver.up(plan, { build: false });
    expect(docker.images.get("fluxiq-cloud/runner:0.1.0")).toMatchObject({ "com.fluxiq.cloud.project": "fluxiq-local" });
    expect(docker.secretsVolumeFiles.get("runner_authority")).toContain("BEGIN CERTIFICATE");
  });

  it("runs the prepare commands in the checkout, in order and through cmd.exe on Windows, before building the runner image", async () => {
    const { docker, driver, plan, context } = setUp();
    await driver.up(plan, { build: false });
    const order = docker.calls.filter((call) => call.command === "cmd.exe" || (call.command === "docker" && call.args[0] === "build")).map((call) => [call.command, call.args.join(" "), call.cwd]);
    expect(order).toEqual([
      ["cmd.exe", "/d /c pnpm --filter @example/extension build", context],
      ["cmd.exe", "/d /c pnpm --filter @example/runner build", context],
      ["docker", expect.stringContaining("--tag fluxiq-cloud/runner:0.1.0"), undefined]
    ]);
    const before = docker.calls.length;
    await driver.up(plan, { build: false });
    expect(docker.calls.slice(before).some((call) => call.command === "cmd.exe")).toBe(false);
  });

  it("stops at a prepare command that fails, naming it, before any runner image is built", async () => {
    const { docker, driver, plan } = setUp();
    docker.programs.set("cmd.exe", 1);
    await expect(driver.up(plan, { build: false })).rejects.toThrow('"pnpm --filter @example/extension build" exited 1');
    expect(docker.images.has("fluxiq-cloud/runner:0.1.0")).toBe(false);
  });

  it("refuses a prepare word that cmd.exe could reinterpret", () => {
    expect(() => setUp({}, [["pnpm", "build&calc"]])).toThrow(CloudConfigError);
  });
});
