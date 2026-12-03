// A run's settings frame (settings plan, E2): the frame's value inside a run, the server layer over
// the default outside one, concurrent runs apart, and one frame and one server binding across two
// copies of Core in a process.
import { afterEach, describe, expect, it, vi } from "vitest";
import { automationStudioRunSettings, automationStudioServerSettings, automationStudioSetting, bindAutomationStudioServerSettings, runWithAutomationStudioRunSettings } from "../index.ts";

afterEach(() => bindAutomationStudioServerSettings({}));

describe("automationStudioSetting", () => {
  it("is the default outside every run, and the server layer's value over it", () => {
    expect(automationStudioSetting("retries")).toBe(3);
    expect(automationStudioSetting("model")).toBeUndefined();
    expect(automationStudioSetting("not.a.setting")).toBeUndefined();
    bindAutomationStudioServerSettings({ values: { retries: 8, model: "model.server" } });
    expect(automationStudioSetting("retries")).toBe(8);
    expect(automationStudioSetting("model")).toBe("model.server");
  });

  it("is the frame's value inside a run, and nothing of it outside", () => {
    bindAutomationStudioServerSettings({ values: { retries: 8 } });
    expect(automationStudioRunSettings()).toBeUndefined();
    runWithAutomationStudioRunSettings({ retries: { value: 12, setBy: "run" } }, () => {
      expect(automationStudioSetting("retries")).toBe(12);
      expect(automationStudioRunSettings()?.["retries"]).toEqual({ value: 12, setBy: "run" });
      // A key the frame lacks is not borrowed from the server layer: the frame is the whole answer.
      expect(automationStudioSetting("model")).toBeUndefined();
    });
    expect(automationStudioSetting("retries")).toBe(8);
  });

  it("keeps concurrent runs apart, and a child frame replaces its parent's whole", async () => {
    const seen: number[] = [];
    await Promise.all(
      [10, 20].map((retries) =>
        runWithAutomationStudioRunSettings({ retries: { value: retries, setBy: "run" } }, async () => {
          await new Promise((resolve) => setTimeout(resolve, retries === 10 ? 5 : 1));
          seen.push(automationStudioSetting<number>("retries") as number);
        })
      )
    );
    expect(seen.sort()).toEqual([10, 20]);
    runWithAutomationStudioRunSettings({ retries: { value: 10, setBy: "run" } }, () => {
      runWithAutomationStudioRunSettings({}, () => expect(automationStudioSetting("retries")).toBeUndefined());
    });
  });
});

describe("two copies of Core in one process", () => {
  it("see the same run frame and the same server binding", async () => {
    vi.resetModules();
    const first = await import("../index.ts");
    vi.resetModules();
    const second = await import("../index.ts");
    expect(second.runWithAutomationStudioRunSettings).not.toBe(first.runWithAutomationStudioRunSettings);
    first.bindAutomationStudioServerSettings({ values: { retries: 6 } });
    expect(second.automationStudioSetting("retries")).toBe(6);
    expect(second.automationStudioServerSettings()).toBe(first.automationStudioServerSettings());
    first.runWithAutomationStudioRunSettings({ retries: { value: 15, setBy: "run" } }, () => {
      expect(second.automationStudioSetting("retries")).toBe(15);
    });
  });

  it("see the same service binding and caller frame", async () => {
    vi.resetModules();
    const first = await import("../../../framework/settings/index.ts");
    vi.resetModules();
    const second = await import("../../../framework/settings/index.ts");
    expect(second.SettingsBinding).not.toBe(first.SettingsBinding);
    const owner = {};
    first.SettingsBinding.bind(owner, { server: { values: { retries: 6 } }, panel: new first.SettingsPanelStore() });
    expect(second.SettingsBinding.of(owner).server.values).toEqual({ retries: 6 });
    await first.SettingsCallerFrame.within({ run: { values: { retries: 11 } } }, async () => {
      expect(second.SettingsCallerFrame.current().run?.values).toEqual({ retries: 11 });
      expect((await second.resolveSettingsForRun(owner, { projectId: "p" }))["retries"]).toMatchObject({ value: 11, setBy: "run" });
    });
  });
});
