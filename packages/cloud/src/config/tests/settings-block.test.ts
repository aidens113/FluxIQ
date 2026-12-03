import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CloudConfigError } from "../cloud-config-error.ts";
import { parseCloudConfig } from "../parse-cloud-config.ts";

const local = JSON.parse(readFileSync(new URL("../../../examples/local.config.json", import.meta.url), "utf8")) as Record<string, unknown>;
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
    expect(issues({ server: { profile: "local", signup: "open", modelProvidersEnabled: true } })).toEqual(["settings.server.profile: is set by the config's own mode", "settings.server.signup: is set by the config's own signup"]);
  });
});
