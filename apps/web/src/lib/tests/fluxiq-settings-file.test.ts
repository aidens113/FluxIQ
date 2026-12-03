// @fluxiq-test-group real-sql
// The web panel and its settings file (FLUXIQ_SETTINGS_FILE): read once when the server starts, given to
// every instance it opens, and a missing or wrong one starts nothing.
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeFluxIQWebRuntime, initializeFluxIQWebRuntime, reloadFluxIQWebInstance } from "../fluxiq";

vi.mock("../../server/owner-claim", () => ({
  prepareOwnerClaim: async () => ({ claimed: false, codeFile: "/setup-code-file" }),
  prepareLocalFirstRun: async () => ({ state: "claimed", link: null, revokedSessions: 0 })
}));
// Closing imports this lazily; imported here, its first transform is paid while the file is collected (t868).
import "../../server/provisioning-listener";

type WebGlobal = typeof globalThis & { __fluxiqWebRuntime?: unknown; __fluxiqWebSettingsFile?: unknown };

let root: string;
let file: string;

beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), "fluxiq-web-settings-"));
  file = path.join(root, "fluxiq.settings.json");
  mkdirSync(path.join(root, "host"));
  for (const name of ["FLUXIQ_HOST_MODULE", "FLUXIQ_DOMAIN_ID", "FLUXIQ_HOST_DOMAIN", "FLUXIQ_PROFILE"]) vi.stubEnv(name, "");
  vi.stubEnv("FLUXIQ_IMPORTER_ROOT", path.join(root, "host"));
  vi.stubEnv("FLUXIQ_CLIENT_GATEWAY_ENABLED", "false");
  vi.stubEnv("FLUXIQ_SETTINGS_FILE", file);
});

afterEach(async () => {
  await closeFluxIQWebRuntime();
  delete (globalThis as WebGlobal).__fluxiqWebRuntime;
  delete (globalThis as WebGlobal).__fluxiqWebSettingsFile;
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 });
});

const write = (settings: Record<string, unknown>): void => writeFileSync(file, JSON.stringify({ version: 1, settings }));

describe("the web panel's settings file", () => {
  it("is the server layer of the instance it opens, is said at start, and a change waits for a restart", async () => {
    write({ recordings: false });
    const logged: string[] = [];
    vi.spyOn(console, "info").mockImplementation((line: unknown) => void logged.push(String(line)));
    const fluxiq = await initializeFluxIQWebRuntime();
    expect(logged.join("\n")).toContain("(1 value)");
    expect(await fluxiq.programs.offlineSettings.resolvedFor("project-1")).toEqual({ recordings: { value: false, setBy: "server" }, offlineEngine: { value: true, setBy: "default" } });
    write({ offlineEngine: false });
    const reloaded = await reloadFluxIQWebInstance();
    expect(await reloaded.programs.offlineSettings.resolvedFor("project-1")).toEqual({ recordings: { value: false, setBy: "server" }, offlineEngine: { value: true, setBy: "default" } });
  });

  it("starts nothing when it is missing or wrong", async () => {
    await expect(initializeFluxIQWebRuntime()).rejects.toThrow(`${file}: there is no settings file here. FLUXIQ_SETTINGS_FILE names it`);
    write({ retrys: 3 });
    await expect(initializeFluxIQWebRuntime()).rejects.toThrow(`${file}: settings.retrys: is not a setting. Did you mean retries?`);
    expect(existsSync(path.join(root, "host", ".fluxiq"))).toBe(false);
  });

  it("leaves every setting at Core's default when no file is named", async () => {
    vi.stubEnv("FLUXIQ_SETTINGS_FILE", "");
    const fluxiq = await initializeFluxIQWebRuntime();
    expect(await fluxiq.programs.offlineSettings.resolvedFor("project-1")).toMatchObject({ recordings: { setBy: "default" }, offlineEngine: { setBy: "default" } });
  });
});
