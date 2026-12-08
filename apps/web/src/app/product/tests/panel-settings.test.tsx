import { bindServerSettings, parseServerSettingsFile } from "fluxiq";
import { nestSettingsValues } from "fluxiq/settings";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ workspace: {} as Record<string, unknown>, signedIn: true, released: 0 }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => ({ value: "dummy-session" }) }) }));
vi.mock("../../../lib/workspaces", () => ({
  workspaceFluxIQ: async () => state.signedIn
    ? { workspaceId: "workspace-main", fluxiq: { programs: { settings: { server: () => bound(), workspace: async () => state.workspace } } }, release: () => { state.released += 1; } }
    : null
}));
vi.mock("next/navigation", () => ({ notFound: vi.fn(() => { throw new Error("not-found"); }) }));
import { readPanelSettingsChange } from "../../api/panel/settings/read-change";
import { currentPanelPreset, requirePanelScreen } from "../preset";
import { currentPanelBranding, currentPanelSettings, effectivePanelPreset } from "../server";
import { resetPanelProductState } from "./support";

let layer: ReturnType<typeof parseServerSettingsFile>["layer"] = {};
const bound = () => layer;

/** A settings file that sets the panel's preset and branding, parsed and checked as the server's own loader does. */
function useSettingsFile(values: Record<string, unknown>): void {
  layer = parseServerSettingsFile(JSON.stringify({ version: 1, settings: nestSettingsValues(values) }), "fluxiq.settings.json").layer;
  bindServerSettings(layer);
}

const FILE = { "panel.preset": "task-automation", "panel.brand.name": "Acme Data", "panel.brand.accent": "#0b5cad", "panel.brand.logo": "https://cdn.example.org/acme.svg" };

beforeEach(() => {
  state.workspace = {};
  state.signedIn = true;
  state.released = 0;
  layer = {};
});
afterEach(() => {
  bindServerSettings({});
  resetPanelProductState();
});

describe("the panel's preset and branding from a settings file", () => {
  it("hides a screen the file's preset does not list, and answers it not found", () => {
    useSettingsFile(FILE);
    expect(currentPanelPreset().id).toBe("task-automation");
    expect(currentPanelPreset().pages).not.toContain("data");
    expect(() => requirePanelScreen("data")).toThrow("not-found");
    expect(() => requirePanelScreen("runs")).not.toThrow();
  });

  it("shows the file's name, logo and accent", async () => {
    useSettingsFile(FILE);
    const branding = await currentPanelBranding();
    expect(branding).toMatchObject({ name: "Acme Data", shortName: "Acme Data", logoUrl: "https://cdn.example.org/acme.svg" });
    expect(branding.style).toMatchObject({ "--accent": "#0b5cad", "--focus": "#0b5cad" });
    const settings = await currentPanelSettings();
    expect(settings.brand.name).toEqual({ value: "Acme Data", setBy: "server", from: "fluxiq.settings.json" });
  });

  it("is the full preset and stock branding with no file and nothing set", async () => {
    expect(currentPanelPreset().id).toBe("full");
    expect((await effectivePanelPreset()).id).toBe("full");
    expect(await currentPanelBranding()).toMatchObject({ name: "FluxIQ", logoUrl: null, style: {} });
  });
});

describe("a workspace's value over the file's", () => {
  it("wins for the preset and for each brand value it sets, and the rest stay the file's", async () => {
    useSettingsFile(FILE);
    state.workspace = { "panel.preset": "data-collection", "panel.brand.name": "Workspace Co", "panel.brand.accent": "#7a1f1f" };
    expect((await effectivePanelPreset()).pages).toContain("data");
    expect((await currentPanelSettings()).preset).toEqual({ value: "data-collection", setBy: "workspace" });
    const branding = await currentPanelBranding();
    expect(branding).toMatchObject({ name: "Workspace Co", logoUrl: "https://cdn.example.org/acme.svg" });
    expect(branding.style["--accent"]).toBe("#7a1f1f");
    expect(state.released).toBeGreaterThan(0);
  });

  it("is not read without a signed-in workspace: the file stands", async () => {
    useSettingsFile(FILE);
    state.workspace = { "panel.brand.name": "Workspace Co" };
    state.signedIn = false;
    expect((await currentPanelBranding()).name).toBe("Acme Data");
  });
});

describe("a bad branding value", () => {
  const refused = (values: Record<string, unknown>): string => {
    const read = readPanelSettingsChange({ scope: "workspace", values });
    return read.ok ? "" : read.error;
  };

  it("is refused by the file with the plain message, and the server does not start from it", () => {
    expect(() => useSettingsFile({ "panel.brand.logo": "http://example.org/logo.svg" })).toThrow("must be an https address");
    expect(() => useSettingsFile({ "panel.brand.accent": "#ffff00" })).toThrow("too light to read on the panel");
  });

  it("is refused by the panel's settings route in the same words", () => {
    expect(refused({ "panel.brand.logo": "javascript:alert(1)" })).toContain("panel.brand.logo: is not valid: must be an https address");
    expect(refused({ "panel.brand.accent": "#ffff00" })).toContain("too light to read on the panel");
    expect(refused({ "panel.brand.accent": "teal" })).toContain("six-digit hex colour");
    expect(refused({ "panel.preset": "everything" })).toContain("panel.preset");
  });

  it("is accepted, and only at the workspace and the file: a project cannot set it", () => {
    expect(refused({ "panel.brand.logo": "/product/assets/logo.svg", "panel.brand.accent": "#0b5cad", "panel.brand.name": "Acme" })).toBe("");
    const project = readPanelSettingsChange({ scope: "project", projectId: "p1", values: { "panel.brand.name": "Acme" } });
    expect(project.ok).toBe(false);
  });
});
