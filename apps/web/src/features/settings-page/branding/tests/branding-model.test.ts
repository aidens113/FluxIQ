import { describe, expect, it } from "vitest";
import type { EngineSettingItem } from "../../engine-settings";
import { brandingChange } from "../branding-change";
import { describeSettingSource } from "../describe-setting-source";
import { shapeBrandingRows } from "../shape-branding-rows";

const LAYERS = ["default", "server", "workspace"] as const;
const item = (key: string, extra: Partial<EngineSettingItem> = {}): EngineSettingItem => ({ key, kind: "access", description: key, value: undefined, setBy: "default", merge: "replace", layers: LAYERS, ...extra });

const ITEMS: EngineSettingItem[] = [
  item("panel.preset", { value: "task-automation", setBy: "server", from: "fluxiq.settings.json", defaultValue: "full", serverValue: "task-automation" }),
  item("panel.brand.name", { value: "Workspace Co", setBy: "workspace", workspaceValue: "Workspace Co", serverValue: "Acme Data", serverFrom: "fluxiq.settings.json" }),
  item("panel.brand.logo", { derivedDefault: "the registered product's logo, else FluxIQ's mark." }),
  item("panel.brand.accent", { value: "#0b5cad", setBy: "server", from: "fluxiq.settings.json" })
];

describe("where a branding value came from", () => {
  it("says the default, the file (named) or the workspace", () => {
    expect(describeSettingSource("default")).toBe("the default");
    expect(describeSettingSource("server", "fluxiq.settings.json")).toBe("set in the settings file (fluxiq.settings.json)");
    expect(describeSettingSource("server")).toBe("set in the settings file");
    expect(describeSettingSource("workspace")).toBe("set for this workspace");
  });
});

describe("the branding rows", () => {
  it("are the four settings in the page's order, each with its value in use, its source and the workspace's own value", () => {
    const rows = shapeBrandingRows(ITEMS);
    expect(rows.map((row) => row.field.key)).toEqual(["panel.brand.name", "panel.brand.logo", "panel.brand.accent", "panel.preset"]);
    expect(rows[0]).toMatchObject({ effective: "Workspace Co", source: "set for this workspace", workspaceValue: "Workspace Co" });
    expect(rows[1]).toMatchObject({ effective: "", source: "the default", workspaceValue: "", fallback: "the registered product's logo, else FluxIQ's mark." });
    expect(rows[2]).toMatchObject({ effective: "#0b5cad", source: "set in the settings file (fluxiq.settings.json)", workspaceValue: "" });
  });

  it("leave out a setting the server did not send", () => {
    expect(shapeBrandingRows(ITEMS.slice(0, 2)).map((row) => row.field.key)).toEqual(["panel.brand.name", "panel.preset"]);
    expect(shapeBrandingRows([])).toEqual([]);
  });
});

describe("what Save sends", () => {
  const rows = shapeBrandingRows(ITEMS);
  it("is only what changed: a new value, or null to clear one that was emptied", () => {
    expect(brandingChange(rows, {})).toEqual({});
    expect(brandingChange(rows, { "panel.brand.name": "Workspace Co", "panel.brand.accent": "" })).toEqual({});
    expect(brandingChange(rows, { "panel.brand.name": "", "panel.brand.accent": "#7a1f1f", "panel.preset": "full" })).toEqual({ "panel.brand.name": null, "panel.brand.accent": "#7a1f1f", "panel.preset": "full" });
    expect(brandingChange(rows, { "panel.brand.logo": "  https://cdn.example.org/a.svg  " })).toEqual({ "panel.brand.logo": "https://cdn.example.org/a.svg" });
  });
});
