// The one `fluxiq` command from the engine's side: its usage is the SDK's help (the test
// that fails when the two copies drift), the in-process commands are the table's, and the
// two built bins answer alike.
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { COMMAND_HELP, HELP_TEXT } from "@fluxiq/sdk/cli";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEV_USAGE } from "../dev-arguments.ts";
import { runFluxIQCommand } from "../run-command.ts";
import { STORAGE_USAGE } from "../storage/index.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const SDK_BIN = path.resolve(here, "../../../../../sdk/dist/cli/bin.js");
const ENGINE_BIN = path.resolve(here, "../../../../dist/server/cli/main.js");

let exitCode: typeof process.exitCode;
beforeEach(() => void (exitCode = process.exitCode));
afterEach(() => {
  process.exitCode = exitCode;
  vi.restoreAllMocks();
});

describe("the engine's usage and the SDK's help", () => {
  it("are the same text: dev's and storage's usage, written where their flags are read, are the SDK's help for them", () => {
    expect(COMMAND_HELP["dev"]).toContain(DEV_USAGE);
    expect(COMMAND_HELP["storage"]).toContain(STORAGE_USAGE);
    expect(HELP_TEXT).toContain(DEV_USAGE);
    expect(HELP_TEXT).toContain(STORAGE_USAGE);
  });
});

describe("the engine's bin, in process", () => {
  function captured(): { out: () => string; err: () => string } {
    let out = "";
    let err = "";
    vi.spyOn(process.stdout, "write").mockImplementation((text) => ((out += String(text)), true));
    vi.spyOn(process.stderr, "write").mockImplementation((text) => ((err += String(text)), true));
    vi.spyOn(console, "error").mockImplementation((text: unknown) => void (err += `${String(text)}\n`));
    return { out: () => out, err: () => err };
  }

  it("prints the SDK's help for help, no command and every command's --help, exit 0", async () => {
    const text = captured();
    await runFluxIQCommand(["help"]);
    expect(text.out()).toBe(HELP_TEXT);
    expect(process.exitCode).toBe(0);
    await runFluxIQCommand(["dev", "--help"]);
    await runFluxIQCommand(["storage", "-h"]);
    expect(text.out()).toBe(`${HELP_TEXT}${COMMAND_HELP["dev"]}\n${COMMAND_HELP["storage"]}\n`);
  });

  it("routes dev to its own flag reader (a bad flag: usage, exit 2) and storage to its own (exit 2)", async () => {
    const text = captured();
    await runFluxIQCommand(["dev", "--bogus"]);
    expect(process.exitCode).toBe(2);
    expect(text.err()).toContain("Unknown argument: --bogus");
    expect(text.err()).toContain(DEV_USAGE);
    await runFluxIQCommand(["storage", "frobnicate"]);
    expect(process.exitCode).toBe(2);
    expect(text.err()).toContain(STORAGE_USAGE);
  });

  it("refuses an unknown command with the SDK's help, exit 2", async () => {
    const text = captured();
    await runFluxIQCommand(["frobnicate"]);
    expect(process.exitCode).toBe(2);
    expect(text.err()).toContain('Unknown command "frobnicate"');
  });
});

// The built bins need `pnpm --filter @fluxiq/sdk build` and `--filter fluxiq build` first; their
// output is untracked, so a checkout that has not built them runs the rest.
describe.skipIf(!existsSync(SDK_BIN) || !existsSync(ENGINE_BIN))("the two built bins", () => {
  let home = "";
  beforeEach(() => void (home = mkdtempSync(path.join(tmpdir(), "one-command-"))));
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  function run(bin: string, args: string[]): { status: number | null; stdout: string; stderr: string } {
    const result = spawnSync(process.execPath, [bin, ...args], { cwd: home, encoding: "utf8", env: { ...process.env, FLUXIQ_CONFIG_DIR: path.join(home, "cfg"), FLUXIQ_ENDPOINT: "http://127.0.0.1:1", FLUXIQ_KEY: "", FLUXIQ_KEY_FILE: "", FLUXIQ_KEY_PROFILE: "" }, timeout: 60_000 });
    return { status: result.status, stdout: result.stdout, stderr: result.stderr };
  }

  it("print the same help", () => {
    const sdk = run(SDK_BIN, ["help"]);
    const engine = run(ENGINE_BIN, ["help"]);
    expect(sdk.status).toBe(0);
    expect(engine.status).toBe(0);
    expect(sdk.stdout).toBe(HELP_TEXT);
    expect(engine.stdout).toBe(HELP_TEXT);
  });

  it("answer `storage --help` alike", () => {
    for (const bin of [SDK_BIN, ENGINE_BIN]) {
      const result = run(bin, ["storage", "--help"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toBe(`${COMMAND_HELP["storage"]}\n`);
    }
  });

  it("answer `runs` with no server by a plain error and exit 1, never a stack", () => {
    for (const bin of [SDK_BIN, ENGINE_BIN]) {
      const result = run(bin, ["runs"]);
      expect(result.status).toBe(1);
      expect(result.stderr).toMatch(/^fluxiq: /u);
      expect(result.stderr).not.toMatch(/\n\s+at /u);
    }
  });
});
