import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadNamedServerSettings } from "../load-named.ts";
import { serverSettingsStartLine } from "../start-line.ts";

let root: string;
beforeEach(() => { root = mkdtempSync(path.join(os.tmpdir(), "fluxiq-settings-file-")); });
afterEach(() => rmSync(root, { recursive: true, force: true }));

function write(name: string, settings: Record<string, unknown>): string {
  const file = path.join(root, name);
  writeFileSync(file, JSON.stringify({ version: 1, settings }));
  return file;
}

describe("loadNamedServerSettings", () => {
  it("loads nothing when neither the flag nor the variable names a file", () => {
    expect(loadNamedServerSettings({ env: {} })).toBeUndefined();
    expect(loadNamedServerSettings({ env: { FLUXIQ_SETTINGS_FILE: "  " } })).toBeUndefined();
  });

  it("loads the file the variable names, and the flag wins over the variable", () => {
    const variable = write("variable.json", { budgetUsd: 1 });
    const flag = write("flag.json", { budgetUsd: 2, retries: 5 });
    expect(loadNamedServerSettings({ env: { FLUXIQ_SETTINGS_FILE: variable } })).toEqual({ path: variable, count: 1, layer: { values: { budgetUsd: 1 }, from: "variable.json" } });
    expect(loadNamedServerSettings({ flag, env: { FLUXIQ_SETTINGS_FILE: variable } })).toEqual({ path: flag, count: 2, layer: { values: { budgetUsd: 2, retries: 5 }, from: "flag.json" } });
  });

  it("never looks at the variable's file when the flag names one", () => {
    const flag = write("flag.json", {});
    expect(loadNamedServerSettings({ flag, env: { FLUXIQ_SETTINGS_FILE: path.join(root, "gone.json") } })?.path).toBe(flag);
  });

  it("refuses a missing file with its path and what named it", () => {
    const gone = path.join(root, "gone.json");
    expect(() => loadNamedServerSettings({ flag: gone, env: {} })).toThrow(`${gone}: there is no settings file here. --settings names it; give it a file that exists, or leave it out.`);
    expect(() => loadNamedServerSettings({ env: { FLUXIQ_SETTINGS_FILE: gone } })).toThrow(`${gone}: there is no settings file here. FLUXIQ_SETTINGS_FILE names it; give it a file that exists, or leave it out.`);
  });

  it("refuses a folder", () => {
    const folder = path.join(root, "folder");
    mkdirSync(folder);
    expect(() => loadNamedServerSettings({ flag: folder, env: {} })).toThrow(`${folder}: is a folder. --settings must name the settings file itself.`);
  });
});

describe("serverSettingsStartLine", () => {
  it("says the path and how many values the file sets", () => {
    const file = write("fluxiq.settings.json", { budgetUsd: 2, deadlines: { llmCallMs: 30_000, judgeMs: 30_000 } });
    expect(serverSettingsStartLine(loadNamedServerSettings({ flag: file, env: {} })!)).toBe(`Settings file: ${file} (3 values)`);
    expect(serverSettingsStartLine({ path: file, count: 1, layer: {} })).toBe(`Settings file: ${file} (1 value)`);
  });
});
