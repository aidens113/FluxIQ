import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CloudConfigError } from "../cloud-config-error.ts";
import { parseCloudConfig } from "../parse-cloud-config.ts";

const local = JSON.parse(readFileSync(new URL("../../../examples/local.config.json", import.meta.url), "utf8")) as Record<string, unknown>;
const selfHostedFile = JSON.parse(readFileSync(new URL("../../../examples/self-hosted.config.json", import.meta.url), "utf8")) as Record<string, unknown>;
const parse = (settings?: unknown) => parseCloudConfig(JSON.stringify(settings === undefined ? local : { ...local, settings }), "/configs/fluxiq-cloud.config.json");

function issues(settings: unknown): string[] {
  try {
    parse(settings);
  } catch (error) {
    if (error instanceof CloudConfigError) return error.issues.map((issue) => `${issue.path}: ${issue.message}`);
    throw error;
  }
  return [];
}

describe("the settings block", () => {
  it("is kept as written, and null when the config has none", () => {
    expect(parse({ budgetUsd: 2, deadlines: { llmCallMs: 30_000 } }).settings).toEqual({ budgetUsd: 2, deadlines: { llmCallMs: 30_000 } });
    expect(parse().settings).toBeNull();
  });

  it("is an object, and never repeats what the config says in its own words", () => {
    expect(issues("cheap")).toEqual(["settings: must be an object"]);
    expect(issues({ server: { signup: "open", modelProvidersEnabled: true } })).toEqual(["settings.server.signup: is set by the config's own signup"]);
    expect(issues({ server: { publicOrigin: "https://elsewhere.example", gateway: { host: "127.0.0.1", limits: { maxFrameBytes: 4096 } }, provisioning: { listen: "10.0.0.1:4780" }, email: { sender: "none" }, environments: { driver: "fake" } } })).toEqual([
      "settings.server.publicOrigin: is set by the config's domain and ports",
      "settings.server.gateway.host: is set by the package: the gateway is reached through Caddy",
      "settings.server.provisioning: is set by the config's mode and provisioning",
      "settings.server.email: is set by the config's email",
      "settings.server.environments: is set by the config's environments"
    ]);
  });

  it("reads a setting named with dots the same as one written nested", () => {
    expect(issues({ "server.publicOrigin": "https://elsewhere.example", "server.gateway.host": "127.0.0.1", "server.gateway.limits.maxFrameBytes": 4096 })).toEqual([
      "settings.server.publicOrigin: is set by the config's domain and ports",
      "settings.server.gateway.host: is set by the package: the gateway is reached through Caddy"
    ]);
    expect(issues({ server: { "provisioning.listen": "10.0.0.1:4780" } })).toEqual(["settings.server.provisioning: is set by the config's mode and provisioning"]);
  });

  it("accepts server.profile when it is the profile the mode runs, and refuses any other by its path", () => {
    expect(issues({ server: { profile: "service" } })).toEqual([]);
    expect(issues({ "server.profile": "service" })).toEqual([]);
    expect(parse({ server: { profile: "service" } }).settings).toEqual({ server: { profile: "service" } });
    expect(issues({ server: { profile: "local" } })).toEqual(['settings.server.profile: is "local", but mode "service" runs the "service" profile: write "service" or leave it out']);
    expect(issues({ "server.profile": "self-hosted" })).toEqual(['settings.server.profile: is "self-hosted", but mode "service" runs the "service" profile: write "service" or leave it out']);
    const selfHosted = (settings: unknown) => {
      try {
        parseCloudConfig(JSON.stringify({ ...selfHostedFile, settings }), "/configs/fluxiq-cloud.config.json");
      } catch (error) {
        if (error instanceof CloudConfigError) return error.issues.map((issue) => `${issue.path}: ${issue.message}`);
        throw error;
      }
      return [];
    };
    expect(selfHosted({ server: { profile: "self-hosted" } })).toEqual([]);
    expect(selfHosted({ server: { profile: "service" } })).toEqual(['settings.server.profile: is "service", but mode "self-hosted" runs the "self-hosted" profile: write "self-hosted" or leave it out']);
  });

  it("carries other settings, such as the panel's preset, as written", () => {
    expect(issues({ panel: { preset: "data-collection" } })).toEqual([]);
    expect(parse({ "panel.preset": "task-automation" }).settings).toEqual({ "panel.preset": "task-automation" });
  });
});
