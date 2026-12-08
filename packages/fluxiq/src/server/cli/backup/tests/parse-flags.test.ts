import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runFluxIQCommand } from "../../run-command.ts";
import { BACKUP_USAGE } from "../backup-usage.ts";
import { EXPORT_USAGE } from "../export-usage.ts";
import { parseFlags } from "../parse-flags.ts";
import { runBackupCommand } from "../run-backup-command.ts";
import { runExportCommand } from "../run-export-command.ts";

// The operator commands' flags and usage, with no data root touched: each
// refusal names what was wrong, exits 2 and prints the usage.

function io(env: Record<string, string | undefined> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  return { out, err, io: { stdout: (text: string) => void out.push(text), stderr: (text: string) => void err.push(text), env } };
}

describe("parseFlags", () => {
  const kinds = { root: "value", live: "switch" } as const;

  it("reads `--name value`, `--name=value` and a switch", () => {
    expect(parseFlags(["--root", "/data", "--live"], kinds)).toEqual({ ok: true, flags: { root: "/data", live: true } });
    expect(parseFlags(["--root=/data"], kinds)).toEqual({ ok: true, flags: { root: "/data" } });
  });

  it("refuses an unknown flag, a positional, a repeat, a missing value and a valued switch", () => {
    expect(parseFlags(["--bogus"], kinds)).toEqual({ ok: false, error: "Unknown argument: --bogus" });
    expect(parseFlags(["data"], kinds)).toEqual({ ok: false, error: "Unexpected argument: data" });
    expect(parseFlags(["--root", "a", "--root", "b"], kinds)).toEqual({ ok: false, error: "--root may be given once." });
    expect(parseFlags(["--root"], kinds)).toEqual({ ok: false, error: "--root needs a value." });
    expect(parseFlags(["--root", "--live"], kinds)).toEqual({ ok: false, error: "--root needs a value." });
    expect(parseFlags(["--root="], kinds)).toEqual({ ok: false, error: "--root needs a value." });
    expect(parseFlags(["--live=yes"], kinds)).toEqual({ ok: false, error: "--live takes no value." });
    expect(parseFlags(["--__proto__", "x"], kinds)).toEqual({ ok: false, error: "Unknown argument: --__proto__" });
  });
});

describe("fluxiq backup usage", () => {
  it("prints the usage for --help, exit 0, and asks for an action, exit 2", async () => {
    const help = io();
    expect(await runBackupCommand(["--help"], help.io)).toBe(0);
    expect(help.out.join("")).toBe(`${BACKUP_USAGE}\n`);
    const createHelp = io();
    expect(await runBackupCommand(["create", "--help"], createHelp.io)).toBe(0);
    const none = io();
    expect(await runBackupCommand([], none.io)).toBe(2);
    expect(none.err.join("")).toContain("Name what to do");
  });

  it("refuses an unknown action, a missing required flag and a missing root, exit 2, writing nothing", async () => {
    const unknown = io();
    expect(await runBackupCommand(["frobnicate"], unknown.io)).toBe(2);
    expect(unknown.err.join("")).toContain("Unknown backup action: frobnicate");
    const inherited = io();
    expect(await runBackupCommand(["toString"], inherited.io)).toBe(2);
    const noKey = io({ FLUXIQ_ROOT: "/data" });
    expect(await runBackupCommand(["create", "--out", "/backups/a.fxbk"], noKey.io)).toBe(2);
    expect(noKey.err.join("")).toContain("--key is required.");
    const noRoot = io();
    expect(await runBackupCommand(["create", "--key", "k", "--out", "o"], noRoot.io)).toBe(2);
    expect(noRoot.err.join("")).toContain("--root");
    const badFlag = io();
    expect(await runBackupCommand(["restore", "--archive", "a", "--key", "k", "--live"], badFlag.io)).toBe(2);
    expect(badFlag.err.join("")).toContain("Unknown argument: --live");
    for (const refused of [unknown, noKey, noRoot, badFlag]) expect(refused.out).toEqual([]);
  });
});

describe("fluxiq export usage", () => {
  it("prints the usage for --help and refuses what is not an account export, exit 2", async () => {
    const help = io();
    expect(await runExportCommand(["--help"], help.io)).toBe(0);
    expect(help.out.join("")).toBe(`${EXPORT_USAGE}\n`);
    const other = io();
    expect(await runExportCommand(["projects"], other.io)).toBe(2);
    expect(other.err.join("")).toContain("Unknown export: projects");
    const noAccount = io({ FLUXIQ_ROOT: "/data" });
    expect(await runExportCommand(["account", "--out", "x.json"], noAccount.io)).toBe(2);
    expect(noAccount.err.join("")).toContain("--account is required.");
  });
});

describe("the engine's bin", () => {
  let exitCode: typeof process.exitCode;
  beforeEach(() => void (exitCode = process.exitCode));
  afterEach(() => {
    process.exitCode = exitCode;
    vi.restoreAllMocks();
  });

  it("routes backup and export to their own commands", async () => {
    let out = "";
    vi.spyOn(process.stdout, "write").mockImplementation((text) => ((out += String(text)), true));
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    await runFluxIQCommand(["backup", "--help"]);
    expect(process.exitCode).toBe(0);
    await runFluxIQCommand(["export", "--help"]);
    expect(process.exitCode).toBe(0);
    expect(out).toBe(`${BACKUP_USAGE}\n${EXPORT_USAGE}\n`);
    await runFluxIQCommand(["backup", "frobnicate"]);
    expect(process.exitCode).toBe(2);
  });
});
