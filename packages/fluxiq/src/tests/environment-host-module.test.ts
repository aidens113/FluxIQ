// @fluxiq-test-group real-sql
// A host module that default-exports an environment, loaded by path as the web
// panel loads host modules (`platform/panel/host-modules/`), registers it on a
// real FluxIQ instance through the real `registerEnvironment`: the domain, the
// runtime bundle of its runtime and the recording domain are all there. The
// host-modules seam test stubs the registration; this one does not.

import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FluxIQ } from "../framework/index.ts";
import { applyHostInstanceRegistrations, loadedHostModulesStore, loadPlatformHostModules, resetPlatformRegistryForTests } from "../platform/panel/index.ts";
import { loadFluxIQHostRegistration } from "../server/host-module/index.ts";

const MODULE = path.join(import.meta.dirname, "kiosk-host-module.ts");
const cleanups: (() => Promise<void>)[] = [];

beforeEach(() => {
  resetPlatformRegistryForTests();
  loadedHostModulesStore.clear();
});
afterEach(async () => {
  loadedHostModulesStore.clear();
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

async function kioskInstance(): Promise<FluxIQ> {
  const root = await mkdtemp(path.join(os.tmpdir(), "fluxiq-kiosk-host-"));
  const options = { rootDir: root, domainId: "kiosk", loadEnv: false, envFiles: [], modelProvidersEnabled: false };
  const setup = FluxIQ.create(options);
  try { await setup.setup(); } finally { await setup.close(); }
  const fluxiq = FluxIQ.create(options);
  cleanups.push(async () => {
    await fluxiq.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  });
  return fluxiq;
}

describe("a host module that default-exports an environment", () => {
  it("is registered on the instance by the real registerEnvironment", async () => {
    const loaded = await loadPlatformHostModules({ value: MODULE });
    expect(loaded.instanceRegistrations).toHaveLength(1);
    const fluxiq = await kioskInstance();

    expect(applyHostInstanceRegistrations(fluxiq, loaded.instanceRegistrations)).toBe(fluxiq);
    expect(fluxiq.domains.maybeGet("kiosk")?.manifest.outputs?.map((output) => output.id)).toEqual(["kiosk.tap", "kiosk.type", "kiosk.pay", "kiosk.read"]);
    const bundle = fluxiq.runtimeBundles.forRuntime("kiosk");
    expect(bundle?.domainId).toBe("kiosk");
    expect(bundle?.evidence?.tools.map((tool) => tool.toolId)).toEqual(["core.show_more"]);
    expect(bundle?.evidence?.runsNodes?.runnable).toEqual(["kiosk.tap", "kiosk.type", "kiosk.pay", "kiosk.read"]);
    expect(fluxiq.programs.automationStudio.nativeRuntimeSummary("kiosk")).toEqual({ bound: true, definitionCount: 4, recordingMapperCount: 1 });
    expect(fluxiq.programs.automationStudio.listRecordingDomains().find((domain) => domain.domainId === "kiosk")?.events.map((event) => event.eventType)).toEqual(["pressed"]);
    // A second registration on the same instance is the real function's own refusal, which a stub would not give.
    expect(() => applyHostInstanceRegistrations(fluxiq, loaded.instanceRegistrations)).toThrow("environment.register.instance_taken");
  });

  it("is registered the same way by the fluxiq command's host loader", async () => {
    const register = await loadFluxIQHostRegistration(MODULE);
    const fluxiq = await kioskInstance();
    expect(register(fluxiq)).toBe(fluxiq);
    expect(fluxiq.runtimeBundles.forRuntime("kiosk")?.domainId).toBe("kiosk");
    expect(fluxiq.programs.automationStudio.nativeRuntimeSummary("kiosk")).toEqual({ bound: true, definitionCount: 4, recordingMapperCount: 1 });
  });
});
