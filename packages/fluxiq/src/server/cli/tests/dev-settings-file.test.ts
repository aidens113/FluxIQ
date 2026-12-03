// @fluxiq-test-group real-sql
// `fluxiq dev --settings <file>`: the file is loaded before anything else, its line is printed, and the
// instance the server serves resolves its values at the server layer. A wrong file starts nothing.
import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FluxIQ } from "../../../framework/index.ts";
import { resolveSettingsForRun } from "../../../framework/settings/index.ts";
import { automationStudioSetting, bindAutomationStudioServerSettings } from "../../../runtime/run-settings/index.ts";
import { runFluxIQCommand } from "../run-command.ts";
import { runDev } from "../run-dev.ts";

vi.setConfig({ testTimeout: 180_000, hookTimeout: 60_000 });

let root: string;

beforeEach(async () => {
  for (const name of ["FLUXIQ_HOST_MODULE", "FLUXIQ_DOMAIN_ID", "FLUXIQ_HOST_DOMAIN", "FLUXIQ_PUBLIC_CLIENT_WS_URL", "FLUXIQ_SETTINGS_FILE"]) vi.stubEnv(name, "");
  root = await mkdtemp(path.join(os.tmpdir(), "fluxiq-dev-settings-"));
});

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  bindAutomationStudioServerSettings({});
  for (let attempt = 0; attempt < 6; attempt += 1) {
    try {
      await rm(root, { recursive: true, force: true });
      return;
    } catch (error) {
      if (attempt === 5) throw error;
      await delay(50 * (attempt + 1));
    }
  }
});

async function write(name: string, settings: Record<string, unknown>): Promise<string> {
  const file = path.join(root, name);
  await writeFile(file, JSON.stringify({ version: 1, settings }));
  return file;
}

/** Serves with the arguments, and answers what was printed and the one instance the server opened. */
async function served(args: { settingsFile?: string }, check: (lines: readonly string[], fluxiq: FluxIQ, apiUrl: string) => Promise<void>): Promise<void> {
  const create = vi.spyOn(FluxIQ, "create");
  const lines: string[] = [];
  const dev = await runDev({ dataDir: path.join(root, "data"), apiPort: 0, gatewayPort: 0, ...args }, (line) => void lines.push(line));
  try {
    expect(create).toHaveBeenCalledTimes(1);
    await check(lines, create.mock.results[0]!.value as FluxIQ, dev.server.apiUrl);
  } finally {
    await dev.stop();
  }
}

describe("fluxiq dev and its settings file", () => {
  it("prints the file and serves with its values at the server layer", async () => {
    const settingsFile = await write("fluxiq.settings.json", { budgetUsd: 2, deadlines: { llmCallMs: 30_000 } });
    await served({ settingsFile }, async (lines, fluxiq, apiUrl) => {
      expect(lines[0]).toBe(`Settings file: ${settingsFile} (2 values)`);
      const resolved = await resolveSettingsForRun(fluxiq.programs.automationStudio, { projectId: "project-1" });
      expect(resolved["budgetUsd"]).toEqual({ value: 2, setBy: "server", from: "fluxiq.settings.json" });
      expect(automationStudioSetting("deadlines.llmCallMs")).toBe(30_000);
      expect((await fetch(`${apiUrl}/api/fluxnode/v1/runs?limit=5`, { headers: { "FluxIQ-Client": "sdk" } })).status).toBe(200);
    });
  });

  it("takes FLUXIQ_SETTINGS_FILE, and the flag wins over it", async () => {
    vi.stubEnv("FLUXIQ_SETTINGS_FILE", await write("variable.json", { budgetUsd: 1 }));
    await served({}, async (lines) => { expect(lines[0]).toBe(`Settings file: ${path.join(root, "variable.json")} (1 value)`); });
    vi.restoreAllMocks();
    const settingsFile = await write("flag.json", { budgetUsd: 3 });
    await served({ settingsFile }, async (lines, fluxiq) => {
      expect(lines[0]).toBe(`Settings file: ${settingsFile} (1 value)`);
      expect((await resolveSettingsForRun(fluxiq.programs.automationStudio, { projectId: "project-1" }))["budgetUsd"]).toEqual({ value: 3, setBy: "server", from: "flag.json" });
    });
  });

  it("says nothing about settings when it is given no file", async () => {
    await served({}, async (lines) => { expect(lines.join("\n")).not.toContain("Settings file"); });
  });

  it("starts nothing on a missing or wrong file: every problem printed plainly, exit code 1", async () => {
    const errors: string[] = [];
    vi.spyOn(console, "error").mockImplementation((line: unknown) => void errors.push(String(line)));
    // A refused start gives up the channel to the process that started it; here that is the test runner's.
    if (process.connected) vi.spyOn(process, "disconnect").mockImplementation(() => undefined);
    const exitCode = process.exitCode;
    const signals = ["SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"] as const;
    const before = new Map(signals.map((signal) => [signal, process.listeners(signal)]));
    try {
      const dataDir = path.join(root, "data");
      const wrong = await write("wrong.json", { retrys: 3, deadlines: { llmCallMs: 90_000 } });
      await runFluxIQCommand(["dev", "--data-dir", dataDir, "--port", "0", "--gateway-port", "0", "--settings", wrong]);
      const gone = path.join(root, "gone.json");
      await runFluxIQCommand(["dev", "--data-dir", dataDir, "--port", "0", "--gateway-port", "0", "--settings", gone]);
      expect(errors).toEqual([
        `${wrong}: settings.retrys: is not a setting. Did you mean retries?\n${wrong}: settings.deadlines.llmCallMs: must be from 1000 to 45000 milliseconds; it is 90000.`,
        `${gone}: there is no settings file here. --settings names it; give it a file that exists, or leave it out.`
      ]);
      expect(process.exitCode).toBe(1);
      expect(existsSync(dataDir)).toBe(false);
    } finally {
      process.exitCode = exitCode;
      for (const signal of signals) for (const listener of process.listeners(signal)) if (!before.get(signal)!.includes(listener)) process.off(signal, listener);
    }
  });
});
