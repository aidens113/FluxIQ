import { describe, expect, it } from "vitest";
import { ENGINE_TOOLS, SETTINGS_TOOLS, settingsTool } from "../engine-tools";
import { toolsShownTo } from "../tools-shown-to";

describe("engine tools", () => {
  it("link only to panel screens, never to a /programs page", () => {
    expect(ENGINE_TOOLS.map((tool) => tool.href)).toEqual([
      "/settings/background-tasks", "/settings/deployment-sync", "/settings/database-manager", "/settings/docs", "/settings/runtime",
      "/settings/production-runner", "/settings/branding", "/settings/compute", "/settings/saved-logins", "/security/sign-in"
    ]);
  });
  it("finds a Settings tool by its old program id, and nothing for any other id", () => {
    expect(settingsTool("docs")?.href).toBe("/settings/docs");
    expect(settingsTool("secret-keys")).toBeUndefined();
    expect(settingsTool("anything")).toBeUndefined();
  });
  it("lists Branding and Compute beside the other panel tools, each behind the access it needs", () => {
    expect(settingsTool("branding")?.needs).toEqual({ action: "iam:GetAccessSettings", permission: "identity.manage" });
    expect(settingsTool("compute")).toMatchObject({ name: "Compute", href: "/settings/compute", needs: { action: "compute:View" } });
  });
  it("shows a tool that needs an action only to those allowed it", () => {
    const ids = (allowed: string[]) => toolsShownTo(SETTINGS_TOOLS, new Set(allowed)).map((tool) => tool.id);
    expect(ids([])).not.toContain("compute");
    expect(ids([])).not.toContain("branding");
    expect(ids([])).toContain("docs");
    expect(ids(["compute:View"])).toContain("compute");
    expect(ids(["compute:View"])).not.toContain("branding");
    expect(ids(["compute:View", "iam:GetAccessSettings"])).toEqual(SETTINGS_TOOLS.map((tool) => tool.id));
  });
});
