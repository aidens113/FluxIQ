// The directory a process keeps its sealed files in (`./sealed-files.ts`), in the machine's temporary directory.
//
// - **Its own.** No other account may open it, and it is removed as the process exits.
// - **Whose a directory is, is in its name**: the process's id, and the id space that id is counted in (`pidSpace`). A
//   process id says which process only within one such space: two processes that share a temporary directory from
//   two containers, or from two machines, can have the same id, and one cannot ask whether the other's runs.
// - **One a process left behind** (it was killed before it could remove it) is removed by the next process of the same
//   id space that makes its own, once no process of that id runs there. A directory of another id space is never
//   touched: nothing here can tell whether its process runs. Until it is removed it is sealed under a key that is gone.

import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync } from "node:fs";
import { rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const DIRECTORY = "fluxiq-evidence-";
const OWNED_BY = /^fluxiq-evidence-([0-9a-f]{16})-(\d+)-/u;

/** What a directory is made by: where, for which process of which id space, and how that space is asked whether a process runs. */
type Maker = { root: string; space: string; pid: number; running: (pid: number) => boolean; atExit: (remove: () => void) => void };

/** Makes this process's directory and starts removing those left behind in its id space (header); `removed` settles once they are gone. */
export function automationStudioAnswerFirstSealedDirectory(maker: Partial<Maker> = {}): { path: string; removed: Promise<void> } {
  const { root, space, pid, running, atExit }: Maker = { root: os.tmpdir(), space: pidSpace(), pid: process.pid, running: runsHere, atExit: (remove) => { process.once("exit", remove); }, ...maker };
  const removals: Promise<void>[] = [];
  for (const name of readdirSync(root)) {
    const owner = OWNED_BY.exec(name);
    if (owner?.[1] !== space || running(Number(owner[2]))) continue;
    removals.push(rm(path.join(root, name), { recursive: true, force: true }));
  }
  const made = mkdtempSync(path.join(root, `${DIRECTORY}${space}-${pid}-`));
  atExit(() => rmSync(made, { recursive: true, force: true }));
  // One that could not be removed stays as it was, sealed under a key that is gone, and the next process of this id space tries again.
  return { path: made, removed: Promise.allSettled(removals).then(() => undefined) };
}

/**
 * The space this process's id is counted in: the machine (its name, and its boot where the system says it) and, where
 * the system has them, the process-id namespace. Two processes with the same answer see each other's ids.
 */
function pidSpace(): string {
  const parts = [os.hostname()];
  for (const read of [() => readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim(), () => readlinkSync("/proc/self/ns/pid")]) {
    try {
      parts.push(read());
    } catch (error) {
      // A system without these files has one id space for the machine, which its name stands for.
      if (typeof (error as NodeJS.ErrnoException).syscall !== "string") throw error;
    }
  }
  return createHash("sha256").update(parts.join("\n")).digest("hex").slice(0, 16);
}

/** Whether a process of that id runs in this process's id space. */
function runsHere(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== "ESRCH";
  }
}
