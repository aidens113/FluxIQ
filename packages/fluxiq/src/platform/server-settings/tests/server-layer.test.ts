// The settings file as the server layer: what a run resolves from it through the service's binding
// and what the process reads outside a run, under the layers above it, in every copy of Core.
import { afterEach, describe, expect, it, vi } from "vitest";
import { SettingsBinding, SettingsPanelStore, resolveSettingsForRun } from "../../../framework/settings/index.ts";
import { automationStudioSetting, bindAutomationStudioServerSettings } from "../../../runtime/run-settings/index.ts";
import { parseServerSettingsFile, resolveServerSettings } from "../index.ts";

const FILE = "/etc/fluxiq/fluxiq.settings.json";
const file = (settings: Record<string, unknown>) => parseServerSettingsFile(JSON.stringify({ version: 1, settings }), FILE);

afterEach(() => bindAutomationStudioServerSettings({}));

describe("a settings file's values", () => {
  it("reach a run's resolver at the server layer, from naming the file", async () => {
    const owner = {};
    SettingsBinding.bind(owner, { server: file({ budgetUsd: 2, deadlines: { llmCallMs: 30_000 } }).layer, panel: new SettingsPanelStore() });
    const resolved = await resolveSettingsForRun(owner, { projectId: "project-1" });
    expect(resolved["budgetUsd"]).toEqual({ value: 2, setBy: "server", from: "fluxiq.settings.json" });
    expect(resolved["deadlines.llmCallMs"]).toEqual({ value: 30_000, setBy: "server", from: "fluxiq.settings.json" });
    expect(resolved["judge"]).toEqual({ value: "auto", setBy: "default" });
  });

  it("give way to the workspace's value", async () => {
    const owner = {};
    const panel = new SettingsPanelStore();
    SettingsBinding.bind(owner, { server: file({ budgetUsd: 2, judge: "always" }).layer, panel });
    await panel.setWorkspace({ budgetUsd: 5 });
    const resolved = await resolveSettingsForRun(owner, { projectId: "project-1" });
    expect(resolved["budgetUsd"]).toMatchObject({ value: 5, setBy: "workspace" });
    expect(resolved["judge"]).toMatchObject({ value: "always", setBy: "server" });
  });

  it("are read by the process outside a run", () => {
    bindAutomationStudioServerSettings(file({ model: "claude-haiku-5-5" }).layer);
    expect(automationStudioSetting("model")).toBe("claude-haiku-5-5");
    expect(automationStudioSetting("retries")).toBe(3);
  });

  it("are the same in a second copy of Core in the process", async () => {
    vi.resetModules();
    const second = await import("../../../runtime/run-settings/index.ts");
    expect(second.automationStudioSetting).not.toBe(automationStudioSetting);
    const bound = file({ model: "claude-haiku-5-5", budgetUsd: 1 }).layer;
    bindAutomationStudioServerSettings(bound);
    expect(second.automationStudioServerSettings()).toBe(bound);
    expect(second.automationStudioSetting("model")).toBe("claude-haiku-5-5");
    second.bindAutomationStudioServerSettings(file({ budgetUsd: 4 }).layer);
    expect(automationStudioSetting("budgetUsd")).toBe(4);
  });
});

describe("resolveServerSettings", () => {
  it("resolves the server's own settings beside the rest, over Core's defaults", () => {
    expect(resolveServerSettings(undefined)["server.gatewayTrace"]).toEqual({ value: false, setBy: "default" });
    expect(resolveServerSettings(file({ server: { gatewayTrace: true } }).layer)["server.gatewayTrace"]).toEqual({ value: true, setBy: "server", from: "fluxiq.settings.json" });
  });
});
