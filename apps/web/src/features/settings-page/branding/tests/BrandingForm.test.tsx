import React from "react";
import { act, create } from "react-test-renderer";
import { describe, expect, it, vi } from "vitest";
import type { EngineSettingItem, EngineSettingsApi, EngineSettingsRead } from "../../engine-settings";
import { BrandingForm } from "../BrandingForm";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const LAYERS = ["default", "server", "workspace"] as const;
const item = (key: string, extra: Partial<EngineSettingItem> = {}): EngineSettingItem => ({ key, kind: "access", description: key, value: undefined, setBy: "default", merge: "replace", layers: LAYERS, ...extra });
const read = (over: Partial<EngineSettingsRead> = {}): EngineSettingsRead => ({
  canReadAccess: true,
  workspace: {},
  items: [
    item("panel.preset", { value: "full", defaultValue: "full" }),
    item("panel.brand.name", { value: "Acme Data", setBy: "server", from: "fluxiq.settings.json" }),
    item("panel.brand.logo", { derivedDefault: "FluxIQ's mark." }),
    item("panel.brand.accent", { derivedDefault: "FluxIQ's blue." })
  ],
  ...over
});

const textOf = (node: unknown): string => typeof node === "string" ? node : Array.isArray(node) ? node.map(textOf).join("") : node && typeof node === "object" && "children" in node ? textOf((node as { children: unknown }).children) : "";

function render(api: EngineSettingsApi, settings = read()) {
  let tree!: ReturnType<typeof create>;
  act(() => { tree = create(<BrandingForm api={api} settings={settings} />); });
  return tree;
}

describe("the Branding form", () => {
  it("shows each value in use and where it came from, in the panel kit's fields", () => {
    const tree = render({ read: vi.fn(), write: vi.fn() });
    const text = textOf(tree.toJSON());
    expect(text).toContain("In use: Acme Data, set in the settings file (fluxiq.settings.json)");
    expect(text).toContain("Nothing is set here, so FluxIQ's mark. stands");
    expect(text).toContain("Save branding");
    expect(tree.root.findAllByProps({ className: "kit-section" })).toHaveLength(1);
  });

  it("tells a person who cannot read access settings that it is for administrators", () => {
    const tree = render({ read: vi.fn(), write: vi.fn() }, read({ canReadAccess: false, items: [] }));
    expect(textOf(tree.toJSON())).toContain("Only an administrator can see or change branding");
  });

  it("sends only what changed to the workspace, then shows what the server answers", async () => {
    const saved = read({ items: [item("panel.preset", { value: "full" }), item("panel.brand.name", { value: "Workspace Co", setBy: "workspace", workspaceValue: "Workspace Co" }), item("panel.brand.logo"), item("panel.brand.accent")] });
    const write = vi.fn(async () => ({ ok: true as const, settings: saved }));
    const tree = render({ read: vi.fn(), write });
    const input = tree.root.findAllByType("input")[0]!;
    act(() => { input.props.onChange({ target: { value: "Workspace Co" } }); });
    await act(async () => { tree.root.findByType("form").props.onSubmit({ preventDefault() {} }); });
    expect(write).toHaveBeenCalledWith({ scope: "workspace" }, { "panel.brand.name": "Workspace Co" });
    const text = textOf(tree.toJSON());
    expect(text).toContain("In use: Workspace Co, set for this workspace");
    expect(text).toContain("Saved.");
  });

  it("says the server's plain refusal and keeps what was typed", async () => {
    const write = vi.fn(async () => ({ ok: false as const, error: "panel.brand.logo: is not valid: must be an https address, or a path on this panel that starts with a single / (for example /logo.svg). Other kinds of address are refused." }));
    const tree = render({ read: vi.fn(), write });
    const logo = tree.root.findAllByType("input")[1]!;
    act(() => { logo.props.onChange({ target: { value: "http://example.org/x.svg" } }); });
    await act(async () => { tree.root.findByType("form").props.onSubmit({ preventDefault() {} }); });
    expect(textOf(tree.toJSON())).toContain("must be an https address");
    expect(tree.root.findAllByType("input")[1]!.props.value).toBe("http://example.org/x.svg");
  });

  it("does not call the server when nothing changed", async () => {
    const write = vi.fn();
    const tree = render({ read: vi.fn(), write });
    await act(async () => { tree.root.findByType("form").props.onSubmit({ preventDefault() {} }); });
    expect(write).not.toHaveBeenCalled();
    expect(textOf(tree.toJSON())).toContain("Nothing has changed.");
  });
});
