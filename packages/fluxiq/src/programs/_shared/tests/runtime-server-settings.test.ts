// The runtime given a settings file's values (settings plan, E3): bound to its own service and to the
// process, and the server's own settings read from them, never from the old variables.
import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveSettingsForRun } from "../../../framework/settings/index.ts";
import { automationStudioServerSettings, automationStudioSetting, bindAutomationStudioServerSettings } from "../../../runtime/run-settings/index.ts";
import { createGlobalProgramRuntime, type GlobalProgramRuntime, type GlobalProgramRuntimeOptions } from "../runtime.ts";

/** Whether each runtime made here was built with client gateway tracing. */
const traced = vi.hoisted(() => [] as boolean[]);
vi.mock("../../../runtime/recording/gateway-trace/wiring/index.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../runtime/recording/gateway-trace/wiring/index.ts")>();
  return {
    ...actual,
    createAutomationStudioGatewayTraceHost: (input: Parameters<typeof actual.createAutomationStudioGatewayTraceHost>[0]) => {
      traced.push(input.enabled);
      return actual.createAutomationStudioGatewayTraceHost(input);
    }
  };
});

const runtimes: GlobalProgramRuntime[] = [];
function runtime(options: GlobalProgramRuntimeOptions = {}): GlobalProgramRuntime {
  const made = createGlobalProgramRuntime(undefined, options);
  runtimes.push(made);
  return made;
}

afterEach(async () => {
  for (const made of runtimes.splice(0)) {
    made.detach();
    await made.settled();
  }
  traced.length = 0;
  vi.unstubAllEnvs();
  bindAutomationStudioServerSettings({});
});

const layer = { values: { budgetUsd: 2, recordings: false }, from: "fluxiq.settings.json" };

describe("the runtime's server settings", () => {
  it("are the server layer of its service and of the process", async () => {
    const made = runtime({ serverSettings: layer });
    const resolved = await resolveSettingsForRun(made.automationStudio, { projectId: "project-1" });
    expect(resolved["budgetUsd"]).toEqual({ value: 2, setBy: "server", from: "fluxiq.settings.json" });
    expect(automationStudioSetting("budgetUsd")).toBe(2);
    expect(automationStudioServerSettings()).toBe(layer);
    expect(await made.offlineSettings.resolvedFor("project-1")).toEqual({ recordings: { value: false, setBy: "server" }, offlineEngine: { value: true, setBy: "default" } });
  });

  it("give way to a workspace value set in the panel", async () => {
    const made = runtime({ serverSettings: layer });
    await made.offlineSettings.setWorkspace({ recordings: true });
    expect((await resolveSettingsForRun(made.automationStudio, { projectId: "project-1" }))["recordings"]).toMatchObject({ value: true, setBy: "workspace" });
  });

  it("are one service's own, and a runtime given none leaves the process's as they are", async () => {
    runtime({ serverSettings: layer });
    const other = runtime();
    expect((await resolveSettingsForRun(other.automationStudio, { projectId: "project-1" }))["budgetUsd"]).toMatchObject({ value: 0.25, setBy: "default" });
    expect(automationStudioSetting("budgetUsd")).toBe(2);
  });

  it("switch client gateway tracing, and FLUXIQ_CLIENT_GATEWAY_TRACE does not", () => {
    vi.stubEnv("FLUXIQ_CLIENT_GATEWAY_TRACE", "1");
    runtime();
    runtime({ serverSettings: { values: { "server.gatewayTrace": true }, from: "fluxiq.settings.json" } });
    expect(traced).toEqual([false, true]);
  });
});
