// @fluxiq-test-group real-sql
// `fluxiq dev` serves the instance's one FluxNode service (t1114 B12): the FluxNode API answers from the service the
// runtime built, the one its chat runs through, and no second service is ever made. With `--browsers`, that one
// service is given the managed-host pool for the instance's domain. A real data directory and instance; the managed
// browser launcher is a stub that refuses to start one. No model, no browser, no money.
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FluxNodeService, FluxNodeServiceSource } from "../../../framework/automation-service/service/fluxnode/index.ts";
import { runDev } from "../run-dev.ts";

/** Every FluxNode service made in this process, with what it was made from. */
const made = vi.hoisted(() => ({ services: [] as Array<{ source: FluxNodeServiceSource; service: FluxNodeService }> }));

vi.mock("../../../framework/automation-service/service/fluxnode/index.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../framework/automation-service/service/fluxnode/index.ts")>();
  return {
    ...actual,
    createFluxNodeService: (source: FluxNodeServiceSource) => {
      const service = actual.createFluxNodeService(source);
      made.services.push({ source, service });
      return service;
    }
  };
});

vi.setConfig({ testTimeout: 180_000, hookTimeout: 60_000 });

let root: string;

beforeEach(async () => {
  vi.stubEnv("FLUXIQ_HOST_MODULE", "");
  vi.stubEnv("FLUXIQ_DOMAIN_ID", "");
  vi.stubEnv("FLUXIQ_HOST_DOMAIN", "");
  vi.stubEnv("FLUXIQ_PUBLIC_CLIENT_WS_URL", "");
  made.services.length = 0;
  root = await mkdtemp(path.join(os.tmpdir(), "fluxiq-run-dev-"));
});

afterEach(async () => {
  vi.unstubAllEnvs();
  for (let attempt = 0; attempt < 6; attempt += 1) {
    try {
      await rm(root, { recursive: true, force: true });
      return;
    } catch (error) {
      if (attempt === 5) throw error;
      await delay(50 * (attempt + 1));
    }
  }
});

const quiet = (): void => undefined;

describe("fluxiq dev and the FluxNode service", () => {
  it("answers the FluxNode API from the instance's one service and makes no second one", async () => {
    const dev = await runDev({ dataDir: root, apiPort: 0, gatewayPort: 0 }, quiet);
    try {
      expect(made.services).toHaveLength(1);
      const { source, service } = made.services[0]!;
      expect(source.hosts).toBeUndefined();
      const list = vi.spyOn(service, "list");
      const response = await fetch(`${dev.server.apiUrl}/api/fluxnode/v1/runs?limit=5`, { headers: { "FluxIQ-Client": "sdk" } });
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ runs: [] });
      expect(list).toHaveBeenCalledTimes(1);
    } finally {
      await dev.stop();
    }
    expect(made.services).toHaveLength(1);
  });

  it("gives that one service the managed-host pool for the instance's domain when browsers are asked for", async () => {
    vi.stubEnv("FLUXIQ_DOMAIN_ID", "pool-test");
    const launcher = { launch: vi.fn(async () => { throw new Error("The test launcher starts no browser."); }) };
    // The stub launcher refuses, so the server stops itself after building everything: what it built is what is checked.
    await expect(runDev({ dataDir: root, apiPort: 0, gatewayPort: 0, hosts: 1 }, quiet, { launcher })).rejects.toThrow();
    expect(launcher.launch).toHaveBeenCalled();
    expect(made.services).toHaveLength(1);
    const { source } = made.services[0]!;
    expect(source.domainId).toBe("pool-test");
    expect(source.hosts?.domainId).toBe("pool-test");
  });

  it("refuses browsers without an active domain, and builds no pool for one", async () => {
    const launcher = { launch: vi.fn(async () => { throw new Error("never reached"); }) };
    await expect(runDev({ dataDir: root, apiPort: 0, gatewayPort: 0, hosts: 1 }, quiet, { launcher })).rejects.toThrow("Managed browsers require an active domain");
    expect(launcher.launch).not.toHaveBeenCalled();
    expect(made.services).toHaveLength(1);
    expect(made.services[0]!.source.hosts).toBeUndefined();
  });
});
