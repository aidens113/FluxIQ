// A host module that default-exports an environment is registered on the
// instance by `registerEnvironment`; one that exports `registerFluxIQHost` still
// is applied as before. `registerEnvironment` is replaced here so this test
// covers the seam, not the registration (its own tests do).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defineEnvironment, environmentNodeId, type Environment } from "@fluxiq/contracts/environment-nodes";
import { z } from "@fluxiq/sdk";
import type { FluxIQ } from "../../../../framework/index.ts";
import { resetPlatformRegistryForTests } from "../../registry/index.ts";

const registered: Array<{ fluxiq: unknown; environment: Environment }> = [];
vi.mock("../../../../framework/environments/index.ts", () => ({
  registerEnvironment: (fluxiq: unknown, environment: Environment) => { registered.push({ fluxiq, environment }); }
}));

const { applyHostInstanceRegistrations, loadPlatformHostModules, loadedHostModulesStore } = await import("../index.ts");

const environment = defineEnvironment({
  id: "kiosk",
  title: "Ticket kiosk",
  runtime: "kiosk",
  attributes: { role: { weight: 10, showToModel: true }, text: { weight: 20, showToModel: true } },
  identity: { idFrom: ["role", "text"] },
  actions: { tap: { description: "Tap a control.", params: z.object({ target: environmentNodeId() }) } },
  recording: {},
  guidance: { instructions: "Tap a control by its id." }
});

const instance = { id: "instance" } as unknown as FluxIQ;
// Any existing path passes the missing-file check; the injected importer supplies the module.
const MODULE = import.meta.filename;

beforeEach(() => {
  resetPlatformRegistryForTests();
  loadedHostModulesStore.clear();
  registered.length = 0;
});
afterEach(() => loadedHostModulesStore.clear());

describe("a host module that default-exports an environment", () => {
  it("is registered on the instance with registerEnvironment", async () => {
    const loaded = await loadPlatformHostModules({ value: MODULE, importModule: async () => ({ default: environment }) });
    expect(loaded.instanceRegistrations).toHaveLength(1);
    expect(applyHostInstanceRegistrations(instance, loaded.instanceRegistrations)).toBe(instance);
    expect(registered).toEqual([{ fluxiq: instance, environment }]);
  });

  it("is registered beside a registerFluxIQHost the same module exports, host first", async () => {
    const order: string[] = [];
    const loaded = await loadPlatformHostModules({
      value: MODULE,
      importModule: async () => ({ registerFluxIQHost: () => { order.push("host"); }, default: environment })
    });
    expect(loaded.instanceRegistrations).toHaveLength(2);
    applyHostInstanceRegistrations(instance, loaded.instanceRegistrations);
    expect(order).toEqual(["host"]);
    expect(registered).toHaveLength(1);
  });
});

describe("a host module with registerFluxIQHost only", () => {
  it("still registers just its host and no environment", async () => {
    let calls = 0;
    const loaded = await loadPlatformHostModules({ value: MODULE, importModule: async () => ({ default: () => { calls += 1; } }) });
    expect(loaded.instanceRegistrations).toHaveLength(1);
    applyHostInstanceRegistrations(instance, loaded.instanceRegistrations);
    expect(calls).toBe(1);
    expect(registered).toEqual([]);
  });
});
