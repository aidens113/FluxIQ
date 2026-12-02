// @fluxiq-test-group real-sql
// The runtime's one FluxNode service and a server's managed hosts (t1114 B12, seam A): `fluxNodeHosts` is asked once,
// with the runtime's own client gateway and Automation Studio and its active domain, and what it answers is the pool
// that one service is built with (the service refuses a pool for another domain). Without an active domain it is
// never asked. Isolated temporary storage; no model, no browser.

import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FluxIQHostPaths } from "../../../../../framework/index.ts";
import { createGlobalProgramRuntime, type GlobalProgramRuntime } from "../../../runtime.ts";

let root: string;
const open: GlobalProgramRuntime[] = [];

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "fluxiq-runtime-hosts-"));
});

afterEach(async () => {
  for (const runtime of open.splice(0)) {
    runtime.detach();
    try {
      await runtime.settled();
      await runtime.automationStudio.close();
    } finally {
      runtime.secretKeys.close();
    }
  }
  await rm(root, { recursive: true, force: true });
});

/** The host paths of an instance at `root` serving `domainId`. */
function pathsFor(domainId: string): FluxIQHostPaths {
  const fluxiq = path.join(root, ".fluxiq");
  return {
    root, fluxiq, domainId, config: path.join(fluxiq, "config.json"), data: path.join(fluxiq, "data"), databases: path.join(fluxiq, "databases"),
    inputs: path.join(fluxiq, "inputs"), outputs: path.join(fluxiq, "outputs"), streams: path.join(fluxiq, "streams"), domains: path.join(fluxiq, "domains"),
    domainPrograms: path.join(fluxiq, "domain-programs"), domainInputs: path.join(fluxiq, "domain-inputs"), domainOutputs: path.join(fluxiq, "domain-outputs"),
    domainConfigs: path.join(fluxiq, "domain-configs"), domainData: path.join(fluxiq, "domain-data"), domainDatabases: path.join(fluxiq, "domain-databases"),
    recordings: path.join(fluxiq, "recordings"), policies: path.join(fluxiq, "policies"), logs: path.join(fluxiq, "logs"), temp: path.join(fluxiq, "tmp")
  };
}

function boot(...args: Parameters<typeof createGlobalProgramRuntime>): GlobalProgramRuntime {
  const runtime = createGlobalProgramRuntime(...args);
  open.push(runtime);
  return runtime;
}

describe("the runtime's FluxNode service and managed hosts", () => {
  it("asks for the pool once, with the runtime's own gateway, Automation Studio and domain", () => {
    const fluxNodeHosts = vi.fn(() => ({ domainId: "pool-test", run: vi.fn() }));
    const runtime = boot(pathsFor("pool-test"), { modelProvidersEnabled: false, iam: { profile: "local" }, fluxNodeHosts });
    expect(fluxNodeHosts).toHaveBeenCalledTimes(1);
    expect(fluxNodeHosts).toHaveBeenCalledWith({ gateway: runtime.clientGateway, automationStudio: runtime.automationStudio, domainId: "pool-test" });
  });

  it("builds its one service with what it answers: a pool for another domain is refused there", () => {
    expect(() => boot(pathsFor("pool-test"), { modelProvidersEnabled: false, iam: { profile: "local" }, fluxNodeHosts: () => ({ domainId: "another", run: vi.fn() }) }))
      .toThrow("managed_host.domain_mismatch");
  });

  it("never asks without an active domain", () => {
    const fluxNodeHosts = vi.fn(() => ({ domainId: "pool-test", run: vi.fn() }));
    boot(undefined, { modelProvidersEnabled: false, iam: { profile: "local" }, fluxNodeHosts });
    expect(fluxNodeHosts).not.toHaveBeenCalled();
  });
});
