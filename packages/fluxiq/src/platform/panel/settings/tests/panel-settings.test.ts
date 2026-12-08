import { checkSettingsAtLayer, nestSettingsValues } from "@fluxiq/contracts/settings";
import { describe, expect, it } from "vitest";
import { parseServerSettingsFile } from "../../../server-settings/file/index.ts";
import { PANEL_SETTINGS_REGISTRY, SERVER_FILE_REGISTRY } from "../../../server-settings/registry/index.ts";
import { settingProblem } from "../../../server-settings/problems/index.ts";
import { panelBranding } from "../../brand/index.ts";
import { PANEL_PRESET_IDS, applyPanelBrandSettings, resolvePanelSettings, serverPanelSettings } from "../index.ts";

const file = (values: Record<string, unknown>) => parseServerSettingsFile(JSON.stringify({ version: 1, settings: nestSettingsValues(values) }), "fluxiq.settings.json");

/** What a person reads when a value is refused at `layer`. */
function refusal(layer: "server" | "workspace", values: Record<string, unknown>): string {
  const nested = nestSettingsValues(values);
  const checked = checkSettingsAtLayer({ registry: SERVER_FILE_REGISTRY, layer, values: nested });
  return checked.issues.map((issue) => settingProblem(issue, nested).problem).join(" ");
}

describe("the panel's settings", () => {
  it("are panel-only: Core's default, the settings file and the workspace set them, never a client, a FluxNode or a run", () => {
    expect(PANEL_SETTINGS_REGISTRY.map(({ key }) => key)).toEqual(["panel.preset", "panel.brand.name", "panel.brand.logo", "panel.brand.accent"]);
    for (const definition of PANEL_SETTINGS_REGISTRY) {
      expect(definition).toMatchObject({ kind: "access", layers: ["default", "server", "workspace"], carrier: "none" });
      expect(SERVER_FILE_REGISTRY).toContain(definition);
    }
    expect(refusal("workspace", { "panel.preset": "full" })).toBe("");
    expect(checkSettingsAtLayer({ registry: SERVER_FILE_REGISTRY, layer: "client", values: nestSettingsValues({ "panel.preset": "full" }) }).issues).not.toEqual([]);
    expect(checkSettingsAtLayer({ registry: SERVER_FILE_REGISTRY, layer: "run", values: nestSettingsValues({ "panel.brand.name": "X" }) }).issues).not.toEqual([]);
  });

  it("name every preset the preset enum accepts", () => {
    const preset = PANEL_SETTINGS_REGISTRY.find(({ key }) => key === "panel.preset")!;
    for (const id of PANEL_PRESET_IDS) expect(preset.schema.safeParse(id).success).toBe(true);
    expect(preset.schema.safeParse("everything").success).toBe(false);
  });
});

describe("resolving the panel's settings", () => {
  it("is the full preset and no branding with nothing set", () => {
    expect(resolvePanelSettings()).toEqual({
      preset: { value: "full", setBy: "default" },
      brand: { name: { value: undefined, setBy: "default" }, logo: { value: undefined, setBy: "default" }, accent: { value: undefined, setBy: "default" } }
    });
  });

  it("takes the settings file's values over Core's default, and names the file", () => {
    const loaded = file({ "panel.preset": "task-automation", "panel.brand.name": "Acme Data", "panel.brand.accent": "#0b5cad" });
    const settings = resolvePanelSettings({ server: loaded.layer });
    expect(settings.preset).toEqual({ value: "task-automation", setBy: "server", from: "fluxiq.settings.json" });
    expect(settings.brand.name).toMatchObject({ value: "Acme Data", setBy: "server" });
    expect(settings.brand.accent).toMatchObject({ value: "#0b5cad", setBy: "server" });
    expect(settings.brand.logo.setBy).toBe("default");
  });

  it("takes the workspace's value over the file's, key by key", () => {
    const loaded = file({ "panel.preset": "task-automation", "panel.brand.name": "Acme Data" });
    const settings = resolvePanelSettings({ server: loaded.layer, workspace: { "panel.preset": "data-collection" } });
    expect(settings.preset).toEqual({ value: "data-collection", setBy: "workspace" });
    expect(settings.brand.name).toMatchObject({ value: "Acme Data", setBy: "server" });
  });

  it("reads the process's settings file layer with no workspace", () => {
    expect(serverPanelSettings({}).preset).toEqual({ value: "full", setBy: "default" });
  });
});

describe("branding laid over the registered product's", () => {
  it("replaces the name, logo and accent a setting gives and leaves the rest", () => {
    const stock = panelBranding(null);
    const settings = resolvePanelSettings({ server: file({ "panel.brand.name": "Acme Data", "panel.brand.accent": "#0b5cad" }).layer });
    const branded = applyPanelBrandSettings(stock, settings.brand);
    expect(branded).toMatchObject({ name: "Acme Data", shortName: "Acme Data", logoUrl: stock.logoUrl });
    expect(branded.style).toEqual({ "--color-primary": "#0b5cad", "--color-primary-hover": "#0b5cad", "--color-focus": "#0b5cad" });
    expect(applyPanelBrandSettings(stock, resolvePanelSettings().brand)).toEqual(stock);
  });
});

describe("a bad panel value", () => {
  it("is refused with a plain message at the file and at the workspace", () => {
    for (const layer of ["server", "workspace"] as const) {
      expect(refusal(layer, { "panel.brand.logo": "http://example.org/logo.svg" })).toContain("must be an https address, or a path on this panel");
      expect(refusal(layer, { "panel.brand.logo": "//evil.example/logo.svg" })).toContain("single /");
      expect(refusal(layer, { "panel.brand.logo": "javascript:alert(1)" })).toContain("must be an https address");
      expect(refusal(layer, { "panel.brand.logo": "data:image/svg+xml,<svg/>" })).toContain("must be an https address");
      expect(refusal(layer, { "panel.brand.accent": "blue" })).toContain("six-digit hex colour");
      expect(refusal(layer, { "panel.brand.accent": "#ffff00" })).toContain("too light to read on the panel");
      expect(refusal(layer, { "panel.preset": "everything" })).toContain("full, data-collection, task-automation");
    }
    expect(() => file({ "panel.brand.accent": "#ffff00" })).toThrow("too light to read");
  });

  it("accepts an https address, a same-origin path and a readable accent", () => {
    expect(refusal("workspace", { "panel.brand.logo": "https://cdn.example.org/a.svg", "panel.brand.accent": "#0B5CAD", "panel.brand.name": "  Acme  " })).toBe("");
    expect(refusal("workspace", { "panel.brand.logo": "/product/assets/logo.svg" })).toBe("");
  });
});
