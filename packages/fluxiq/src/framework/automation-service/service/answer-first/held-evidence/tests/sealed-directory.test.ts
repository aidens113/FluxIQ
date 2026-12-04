// The directory a process keeps its sealed files in (t1131 B-11): removed as its process exits, and one left behind is
// removed only by a process that can tell its owner no longer runs.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { automationStudioAnswerFirstSealedDirectory } from "../sealed-directory.ts";

const HERE = "a".repeat(16);
const ELSEWHERE = "b".repeat(16);
const MODULE = new URL("../sealed-directory.ts", import.meta.url).href;
const roots: string[] = [];

/** A temporary directory of this test's own, standing for the machine's. */
function root(): string {
  const made = mkdtempSync(path.join(os.tmpdir(), "fluxiq-sealed-directory-test-"));
  roots.push(made);
  return made;
}

/** A directory as a process of `pid`, counted in `space`, left it: with one sealed file in it. */
function leftBy(at: string, space: string, pid: number): string {
  const name = `fluxiq-evidence-${space}-${pid}-left`;
  mkdirSync(path.join(at, name));
  writeFileSync(path.join(at, name, "sealed"), "sealed");
  return name;
}

/**
 * A process of its own that makes its directory under `at`, puts one file in it, says where it is, and then ends as
 * `ending` says: by itself, by `process.exit`, or not at all (it waits to be killed).
 */
function child(at: string, ending: "returns" | "exits" | "waits"): { made: Promise<string>; ended: Promise<void>; kill: () => void } {
  const script = [
    `const { automationStudioAnswerFirstSealedDirectory } = await import(${JSON.stringify(MODULE)});`,
    `const { writeFileSync, writeSync } = await import("node:fs");`,
    `const { join } = await import("node:path");`,
    `const made = automationStudioAnswerFirstSealedDirectory();`,
    `await made.removed;`,
    `writeFileSync(join(made.path, "sealed"), "sealed");`,
    `writeSync(1, made.path + String.fromCharCode(10));`,
    ending === "exits" ? `process.exit(3);` : ending === "waits" ? `setInterval(() => undefined, 1000);` : ``
  ].join("\n");
  const ran = spawn(process.execPath, ["--experimental-strip-types", "--no-warnings", "--input-type=module", "-e", script], { windowsHide: true, env: { ...process.env, TMP: at, TEMP: at, TMPDIR: at }, stdio: ["ignore", "pipe", "pipe"] });
  let said = "";
  let failed = "";
  ran.stderr.on("data", (chunk: Buffer) => { failed += chunk.toString("utf8"); });
  const ended = new Promise<void>((resolve) => { ran.on("close", () => resolve()); });
  const made = new Promise<string>((resolve, reject) => {
    ran.stdout.on("data", (chunk: Buffer) => {
      said += chunk.toString("utf8");
      if (said.includes("\n")) resolve(said.trim());
    });
    void ended.then(() => reject(new Error(`The process ended and named no directory: ${failed}`)));
  });
  return { made, ended, kill: () => { ran.kill("SIGKILL"); } };
}

afterEach(() => {
  for (const made of roots.splice(0)) rmSync(made, { recursive: true, force: true });
});

describe("the directory a process keeps its sealed files in", () => {
  it("B-11: removes what a process of its own id space left behind, once that process no longer runs, and nothing else", async () => {
    const at = root();
    const gone = leftBy(at, HERE, 111);
    const runs = leftBy(at, HERE, 222);
    // The same process id, counted somewhere this process cannot see: whether it runs cannot be asked.
    const another = leftBy(at, ELSEWHERE, 111);
    mkdirSync(path.join(at, "fluxiq-evidence-111-unowned"));
    mkdirSync(path.join(at, "someone-elses"));
    const asked: number[] = [];
    const running = (pid: number): boolean => {
      asked.push(pid);
      return pid === 222;
    };
    const made = automationStudioAnswerFirstSealedDirectory({ root: at, space: HERE, pid: 333, running, atExit: () => undefined });
    await made.removed;
    expect(path.basename(made.path)).toMatch(new RegExp(`^fluxiq-evidence-${HERE}-333-`, "u"));
    expect(readdirSync(at).sort()).toEqual([another, runs, "fluxiq-evidence-111-unowned", path.basename(made.path), "someone-elses"].sort());
    expect(existsSync(path.join(at, gone))).toBe(false);
    expect(existsSync(path.join(at, another, "sealed"))).toBe(true);
    expect(asked.sort()).toEqual([111, 222]);
  });

  it("B-11: two processes that share a temporary directory and cannot see each other never remove each other's", async () => {
    const at = root();
    const exits: (() => void)[] = [];
    // Neither can ask after the other's process: to each, no process of the other's id runs.
    const first = automationStudioAnswerFirstSealedDirectory({ root: at, space: HERE, pid: 7, running: () => false, atExit: (remove) => exits.push(remove) });
    writeFileSync(path.join(first.path, "sealed"), "first");
    const second = automationStudioAnswerFirstSealedDirectory({ root: at, space: ELSEWHERE, pid: 7, running: () => false, atExit: (remove) => exits.push(remove) });
    writeFileSync(path.join(second.path, "sealed"), "second");
    const third = automationStudioAnswerFirstSealedDirectory({ root: at, space: ELSEWHERE, pid: 9, running: (pid) => pid === 7, atExit: (remove) => exits.push(remove) });
    await Promise.all([first.removed, second.removed, third.removed]);
    expect(existsSync(path.join(first.path, "sealed"))).toBe(true);
    expect(existsSync(path.join(second.path, "sealed"))).toBe(true);
    // Each removes its own as it exits, and only its own.
    exits[1]!();
    expect(existsSync(second.path)).toBe(false);
    expect(existsSync(path.join(first.path, "sealed"))).toBe(true);
    expect(existsSync(third.path)).toBe(true);
  });

  it("B-11: removes its own as the process exits, with all it holds", async () => {
    const at = root();
    for (const ending of ["returns", "exits"] as const) {
      const ran = child(at, ending);
      const made = await ran.made;
      expect(path.dirname(made)).toBe(at);
      await ran.ended;
      expect(existsSync(made)).toBe(false);
    }
    expect(readdirSync(at)).toEqual([]);
  }, 120_000);

  it("B-11: one a killed process left behind stays while it could still run, and is removed by the next process once it does not", async () => {
    const at = root();
    const killed = child(at, "waits");
    const left = await killed.made;
    // While its process runs, another of the same id space leaves it alone.
    const beside = child(at, "returns");
    await beside.made;
    await beside.ended;
    expect(existsSync(path.join(left, "sealed"))).toBe(true);
    killed.kill();
    await killed.ended;
    expect(existsSync(path.join(left, "sealed"))).toBe(true);
    const next = child(at, "returns");
    await next.made;
    expect(existsSync(left)).toBe(false);
    await next.ended;
    expect(readdirSync(at)).toEqual([]);
  }, 120_000);
});
