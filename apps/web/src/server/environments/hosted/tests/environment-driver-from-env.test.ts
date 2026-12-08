import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { bindServerSettings, parseServerSettingsFile } from "fluxiq";
import { afterEach, describe, expect, it } from "vitest";
import { environmentDriverFromEnv } from "../environment-driver-from-env";

const SERVICE = { profile: "service", publicOrigin: "https://app.fluxiq.localhost" };
const DOCKER_ENV = {
  driver: "docker",
  docker: { project: "fluxiq-local", image: "fluxiq-cloud/runner:0.1.0", network: "fluxiq-local_runners" }
};
const serverLayer = (server: Record<string, unknown>) =>
  parseServerSettingsFile(JSON.stringify({ version: 1, settings: { server } }), "fluxiq.settings.json").layer;

const roots: string[] = [];
afterEach(() => {
  bindServerSettings({});
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("environmentDriverFromEnv", () => {
  it("builds the fake driver from the settings file layer, ignores legacy env vars, and refuses unset or unknown", () => {
    expect(environmentDriverFromEnv(serverLayer({ environments: { driver: "fake" } })).kind).toBe("fake");
    expect(() => environmentDriverFromEnv({})).toThrow(/environments\.driver_unset: server\.environments\.driver/u);
    expect(() => environmentDriverFromEnv({ FLUXIQ_ENVIRONMENT_DRIVER: "fake" })).toThrow(/environments\.driver_unset: server\.environments\.driver/u);
    expect(() => environmentDriverFromEnv({ values: { "server.environments.driver": "vm" } })).toThrow(/environments\.driver_unknown/u);
  });

  it("builds the compute driver, which reaches this process's compute composition only when it is used", () => {
    expect(environmentDriverFromEnv(serverLayer({ environments: { driver: "compute" } })).kind).toBe("compute");
  });

  it("reads the driver from FLUXIQ_SETTINGS_FILE over default", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "fluxiq-env-driver-"));
    roots.push(dir);
    const file = path.join(dir, "fluxiq.settings.json");
    writeFileSync(file, JSON.stringify({ version: 1, settings: { server: { ...SERVICE, environments: DOCKER_ENV } } }));
    expect(environmentDriverFromEnv({ FLUXIQ_SETTINGS_FILE: file }).kind).toBe("docker");
  });

  it("builds the docker driver from its project, image and network, and refuses it without one, naming the setting", () => {
    expect(environmentDriverFromEnv(serverLayer({ ...SERVICE, environments: DOCKER_ENV })).kind).toBe("docker");
    for (const field of ["project", "image", "network"] as const) {
      const docker = { ...DOCKER_ENV.docker };
      delete (docker as Record<string, unknown>)[field];
      expect(() => environmentDriverFromEnv(serverLayer({ ...SERVICE, environments: { driver: "docker", docker } })))
        .toThrow(new RegExp(`environments\\.driver_incomplete: the docker driver needs server\\.environments\\.docker\\.${field}`, "u"));
    }
    expect(() => environmentDriverFromEnv({
      values: {
        "server.profile": "service",
        "server.publicOrigin": "https://app.fluxiq.localhost",
        "server.environments.driver": "docker",
        "server.environments.docker.project": "fluxiq-local",
        "server.environments.docker.image": "fluxiq-cloud/runner:0.1.0",
        "server.environments.docker.network": "fluxiq-local_runners",
        "server.environments.runner.pids": "many"
      }
    })).toThrow(/server\.environments\.runner\.pids/u);
  });
});
