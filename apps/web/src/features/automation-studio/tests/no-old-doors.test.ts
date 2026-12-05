// FluxNodes are the only way to use FluxIQ Core (the owner's hard rule, 2026-11-30): the panel builds, runs, stops
// and takes over a run only through a FluxNode run with the SDK client. This fails if any production source of the
// panel's Automation Studio or Flows features names an endpoint that was a second door into Core's build or run engine.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const FEATURES = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const SCANNED = ["automation-studio", "flows"];

const REMOVED_ENDPOINTS = [
  "generate-flow-bootstrap-adaptation",
  "run-runtime-session",
  "start-runtime-session",
  "cancel-runtime-session",
  "cancel-flow-bootstrap",
  "pause-runtime-session",
  "resume-runtime-session",
  "get-runtime-run-control",
  "run-project-part",
  "replay-policy-against-recording",
  "carry-on-task-attempt",
  "run-task-again"
];

function sources(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const path = resolve(directory, name);
    if (statSync(path).isDirectory()) return name === "tests" || name === "node_modules" ? [] : sources(path);
    return /\.(ts|tsx|mjs|css|md)$/u.test(name) && !/\.test\.[tj]sx?$/u.test(name) ? [path] : [];
  });
}

describe("the panel's FluxNode-only doors", () => {
  const files = SCANNED.flatMap((feature) => sources(resolve(FEATURES, feature)));

  it("scans the production sources of both features", () => {
    expect(files.length).toBeGreaterThan(100);
    expect(files.some((file) => file.replaceAll("\\", "/").endsWith("/automation-studio/fluxnode-runs/start-flow-run.ts"))).toBe(true);
    expect(files.some((file) => file.replaceAll("\\", "/").endsWith("/flows/editor/use-run.ts"))).toBe(true);
  });

  it("names none of the removed build or run endpoints", () => {
    const found = files.flatMap((file) => {
      const text = readFileSync(file, "utf8");
      return REMOVED_ENDPOINTS.filter((endpoint) => text.includes(endpoint)).map((endpoint) => `${relative(FEATURES, file).replaceAll("\\", "/")} names ${endpoint}`);
    });
    expect(found).toEqual([]);
  });

  it("starts every run through the FluxNode client (`start-flow-run` and `carry-on-run`)", () => {
    const callers = files
      .filter((file) => /\bclient\.start(Flow)?Run\(/u.test(readFileSync(file, "utf8")))
      .map((file) => relative(FEATURES, file).replaceAll("\\", "/"))
      .sort();
    expect(callers).toEqual([
      "automation-studio/fluxnode-runs/carry-on/carry-on-run.ts",
      "automation-studio/fluxnode-runs/start-flow-run.ts"
    ]);
  });
});
