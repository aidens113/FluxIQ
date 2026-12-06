import { afterEach, describe, expect, it } from "vitest";
import { bindServerSettings, parseServerSettingsFile } from "../../server-settings/index.ts";
import { resolveFluxIQDeploymentSettings } from "../index.ts";

const HOSTED = { publicOrigin: "https://app.example.com" };
const fileLayer = (server: Record<string, unknown>) =>
  parseServerSettingsFile(JSON.stringify({ version: 1, settings: { server } }), "fluxiq.settings.json").layer;

afterEach(() => bindServerSettings({}));

describe("server.signup", () => {
  it("is off by default on every profile and ignores legacy FLUXIQ_SIGNUP", () => {
    expect(resolveFluxIQDeploymentSettings({}).signup).toBe("off");
    expect(resolveFluxIQDeploymentSettings({ FLUXIQ_PROFILE: "service", FLUXIQ_SIGNUP: "open" }).signup).toBe("off");
    expect(resolveFluxIQDeploymentSettings(fileLayer({ profile: "service", ...HOSTED })).signup).toBe("off");
    expect(resolveFluxIQDeploymentSettings(fileLayer({ profile: "service", ...HOSTED, signup: "off" })).signup).toBe("off");
  });

  it("opens from the settings file layer only on the service profile", () => {
    expect(resolveFluxIQDeploymentSettings(fileLayer({ profile: "service", ...HOSTED, signup: "open" })).signup).toBe("open");
    expect(resolveFluxIQDeploymentSettings(fileLayer({ profile: "self-hosted", ...HOSTED, signup: "open" })).signup).toBe("off");
    expect(resolveFluxIQDeploymentSettings(fileLayer({ signup: "open" })).signup).toBe("off");
  });

  it("refuses any other value in a raw server layer, naming the setting only", () => {
    expect(() => resolveFluxIQDeploymentSettings({ values: { "server.profile": "service", "server.publicOrigin": HOSTED.publicOrigin, "server.signup": "on" } })).toThrow(/^server\.signup must be off or open\.$/u);
    expect(() => resolveFluxIQDeploymentSettings({ values: { "server.signup": "Open" } })).toThrow(/server\.signup/u);
  });
});
