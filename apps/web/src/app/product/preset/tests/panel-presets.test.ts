import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ notFound: vi.fn(() => { throw new Error("not-found"); }) }));
import { navItemsForPages } from "../../../../features/panel-shell/nav";
import { SETTINGS_TOOLS } from "../../../../features/settings-page/model";
import { bindPanelSettings, unbindPanelSettings } from "../../tests/bind-panel-settings";
import { PANEL_PRESET_IDS } from "fluxiq/settings";
import { BRANDING_PRESET_CHOICES } from "../../../../features/settings-page/branding";
import { ALWAYS_REACHABLE_PAGES, DEFAULT_PANEL_PRESET_ID, PANEL_PRESETS, currentPanelPreset, requirePanelScreen, requirePanelSettingsTool, resolvePanelPreset, settingsToolsForPreset } from "../index";

afterEach(unbindPanelSettings);

const navLabels = (id: string): string[] => navItemsForPages(resolvePanelPreset(id).pages).map((item) => item.label);

describe("each preset's nav", () => {
  it("full lists every screen", () => {
    expect(navLabels("full")).toEqual(["Overview", "Projects", "Flows", "Runs", "Cloud", "Data", "Chats", "API and access", "Usage and billing", "Settings"]);
  });
  it("data-collection lists the screens that collect and show data", () => {
    expect(navLabels("data-collection")).toEqual(["Overview", "Projects", "Flows", "Runs", "Cloud", "Data", "Chats", "API and access", "Usage and billing", "Settings"]);
  });
  it("task-automation hides Data", () => {
    expect(navLabels("task-automation")).toEqual(["Overview", "Projects", "Flows", "Runs", "Cloud", "Chats", "API and access", "Usage and billing", "Settings"]);
  });
  it("every preset keeps Home, Security and Settings reachable and lists only real Settings tools", () => {
    for (const preset of Object.values(PANEL_PRESETS)) {
      for (const page of ALWAYS_REACHABLE_PAGES) expect(preset.pages).toContain(page);
      for (const id of preset.settingsTools) expect(SETTINGS_TOOLS.map((tool) => tool.id)).toContain(id);
      expect(PANEL_PRESETS[preset.id]).toBe(preset);
    }
  });
});

describe("the preset ids", () => {
  it("are the ids the panel.preset setting accepts, and the ones Branding offers", () => {
    expect(Object.keys(PANEL_PRESETS).sort()).toEqual([...PANEL_PRESET_IDS].sort());
    expect(BRANDING_PRESET_CHOICES.map((choice) => choice.id).sort()).toEqual([...PANEL_PRESET_IDS].sort());
  });
  it("list Branding and Compute on every preset, as real Settings tools", () => {
    // Branding and Compute are about the panel itself, not a use case: no preset hides them.
    for (const tool of ["branding", "compute"]) expect(SETTINGS_TOOLS.map((entry) => entry.id)).toContain(tool);
    for (const id of PANEL_PRESET_IDS) for (const tool of ["branding", "compute"]) expect(resolvePanelPreset(id).settingsTools).toContain(tool);
  });
});

describe("the preset a deployment names", () => {
  it("is full when none is named", () => {
    expect(DEFAULT_PANEL_PRESET_ID).toBe("full");
    expect(currentPanelPreset().id).toBe("full");
    expect(resolvePanelPreset("  ").id).toBe("full");
  });
  it("is read from the panel.preset setting", () => {
    bindPanelSettings({ "panel.preset": "task-automation" });
    expect(currentPanelPreset().id).toBe("task-automation");
  });
  it("is a clear error when unknown, naming the choices", () => {
    expect(() => resolvePanelPreset("nope")).toThrow('panel.preset "nope" is not a panel preset. Use one of: full, data-collection, task-automation.');
    expect(() => resolvePanelPreset("constructor")).toThrow("is not a panel preset");
    bindPanelSettings({ "panel.preset": "nope" });
    expect(() => currentPanelPreset()).toThrow("nope");
  });
});

describe("a hidden screen's route", () => {
  it("is refused as not found, and a shown one is served", () => {
    bindPanelSettings({ "panel.preset": "task-automation" });
    expect(() => requirePanelScreen("data")).toThrow("not-found");
    expect(() => requirePanelScreen("runs")).not.toThrow();
    expect(() => requirePanelScreen("settings")).not.toThrow();
    bindPanelSettings({ "panel.preset": "full" });
    expect(() => requirePanelScreen("data")).not.toThrow();
  });
  it("applies to Settings tools too", () => {
    bindPanelSettings({ "panel.preset": "data-collection" });
    expect(settingsToolsForPreset(currentPanelPreset()).map((tool) => tool.id)).toEqual(["docs", "runtime", "branding", "compute"]);
    expect(requirePanelSettingsTool("docs").id).toBe("docs");
    expect(() => requirePanelSettingsTool("secret-keys")).toThrow("not-found");
    expect(() => requirePanelSettingsTool("secret-keys")).toThrow("not-found");
  });
});
