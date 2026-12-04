// The one `fluxiq` command: every command is in the table whichever bin runs it, `dev` and
// `storage` go to the engine (in process when it passes them, else the engine package found
// in the project), and the help is one text.
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { CliEngine } from "../cli-engine.ts";
import type { CliIo } from "../cli-io.ts";
import { COMMAND_HELP } from "../command-help.ts";
import { HELP_TEXT } from "../help-text.ts";
import { runCli } from "../run-cli.ts";

let root = "";
let output = "";
let errors = "";

function io(cwd = root): CliIo {
  return { out: (text) => void (output += text), err: (text) => void (errors += text), env: { FLUXIQ_CONFIG_DIR: path.join(root, "home"), FLUXIQ_ENDPOINT: "" }, cwd };
}

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "sdk-one-command-"));
  output = "";
  errors = "";
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("help", () => {
  it("lists every command, says which need the engine, and carries dev's and storage's whole usage", () => {
    for (const name of ["init", "dev", "storage", "runs", "inspect", "pin", "learn", "help"]) expect(HELP_TEXT).toContain(`fluxiq ${name}`);
    expect(HELP_TEXT).toContain("--settings");
    expect(HELP_TEXT).toContain("FLUXIQ_SETTINGS_FILE");
    expect(HELP_TEXT).toContain("rollback");
    expect(COMMAND_HELP["dev"]).toContain("Needs the engine package");
    expect(COMMAND_HELP["storage"]).toContain("Needs the engine package");
  });

  it("is the same text for `help`, `--help`, `-h` and no command, and exits 0", async () => {
    for (const argv of [[], ["help"], ["--help"], ["-h"]]) {
      output = "";
      expect(await runCli(argv, io())).toBe(0);
      expect(output).toBe(HELP_TEXT);
    }
  });

  it("prints one command's part for `<command> --help` and `help <command>`, and never runs the command", async () => {
    const calls: string[] = [];
    const engine: CliEngine = { dev: async () => (calls.push("dev"), 0), storage: async () => (calls.push("storage"), 0) };
    for (const name of Object.keys(COMMAND_HELP)) {
      output = "";
      expect(await runCli([name, "--help"], io(), engine)).toBe(0);
      expect(output).toBe(`${COMMAND_HELP[name]}\n`);
      output = "";
      expect(await runCli(["help", name], io(), engine)).toBe(0);
      expect(output).toBe(`${COMMAND_HELP[name]}\n`);
    }
    expect(calls).toEqual([]);
    expect(HELP_TEXT).toContain(COMMAND_HELP["pin"]!);
  });

  it("refuses an unknown command with the help and exit code 2", async () => {
    expect(await runCli(["frobnicate"], io())).toBe(2);
    expect(errors).toContain('Unknown command "frobnicate"');
    expect(errors).toContain(HELP_TEXT);
  });
});

describe("dev and storage", () => {
  it("run the engine it is given, with their flags and its exit code", async () => {
    const seen: string[][] = [];
    const engine: CliEngine = { dev: async (args) => (seen.push(["dev", ...args]), 7), storage: async (args) => (seen.push(["storage", ...args]), 3) };
    expect(await runCli(["dev", "--port", "0"], io(), engine)).toBe(7);
    expect(await runCli(["storage", "inspect", "--data-dir", "d"], io(), engine)).toBe(3);
    expect(seen).toEqual([["dev", "--port", "0"], ["storage", "inspect", "--data-dir", "d"]]);
  });

  it("with no engine in the project say which package to install, exit 1, no stack", async () => {
    expect(await runCli(["dev"], io())).toBe(1);
    expect(errors).toContain("pnpm add -D fluxiq");
    expect(errors).toContain("`fluxiq dev`");
    errors = "";
    expect(await runCli(["storage", "inspect"], io())).toBe(1);
    expect(errors).toContain("`fluxiq storage`");
    expect(errors).not.toContain(" at ");
  });

  it("go to the engine package's own bin when the project has one, passing the command, flags and exit code", async () => {
    const engineDir = path.join(root, "node_modules", "fluxiq");
    mkdirSync(path.join(engineDir, "dist"), { recursive: true });
    writeFileSync(path.join(engineDir, "package.json"), JSON.stringify({ name: "fluxiq", bin: { fluxiq: "./dist/main.js" } }));
    const script = path.join(engineDir, "dist", "main.js");
    // The child shares the terminal, so it reports its arguments in a file.
    writeFileSync(script, 'require("node:fs").writeFileSync(__dirname + "/args.json", JSON.stringify(process.argv.slice(2)));\nprocess.exitCode = 5;\n');
    chmodSync(script, 0o755);
    expect(await runCli(["storage", "migrate", "--data-dir", "d"], io())).toBe(5);
    expect(JSON.parse(readFileSync(path.join(engineDir, "dist", "args.json"), "utf8"))).toEqual(["storage", "migrate", "--data-dir", "d"]);
  });
});
