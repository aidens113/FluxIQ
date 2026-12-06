import { afterEach, describe, expect, it } from "vitest";
import { bindServerSettings, parseServerSettingsFile } from "../../server-settings/index.ts";
import { resolveFluxIQProfile } from "../index.ts";

const fileLayer = (server: Record<string, unknown>) =>
  parseServerSettingsFile(JSON.stringify({ version: 1, settings: { server } }), "fluxiq.settings.json").layer;

afterEach(() => bindServerSettings({}));

describe("resolveFluxIQProfile", () => {
  it("is local by default and ignores legacy FLUXIQ_PROFILE", () => {
    expect(resolveFluxIQProfile({})).toBe("local");
    expect(resolveFluxIQProfile({ FLUXIQ_PROFILE: "service" })).toBe("local");
  });

  it.each(["local", "self-hosted", "service"] as const)("reads %s from the settings file layer over default", (profile) => {
    expect(resolveFluxIQProfile(fileLayer({ profile }))).toBe(profile);
    bindServerSettings(fileLayer({ profile }));
    expect(resolveFluxIQProfile({})).toBe(profile);
  });

  it("throws on an unknown profile in a raw server layer", () => {
    expect(() => resolveFluxIQProfile({ values: { "server.profile": "cloud" } })).toThrow(/server\.profile must be/u);
  });
});
