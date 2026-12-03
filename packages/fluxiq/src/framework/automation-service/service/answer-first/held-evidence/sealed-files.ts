// What a process puts out of its memory and reads back itself, sealed (t1131 finding 10): each file is encrypted under a key
// that exists in this process's memory alone, so nothing here can be read by anything else, or by a Core that starts later.
//
// - **Where.** A directory of the process's own in the machine's temporary directory, which no other account may open. It is
//   removed as the process exits. One a process left behind is removed by the next that makes its own, and until then is
//   sealed under a key that is gone.
// - **Writes of one name go one at a time, in the order asked**, and a removal waits its turn among them.
// - **A read is at once**, and a file that is not there, that the machine does not give, or that does not open under the key
//   reads as nothing: the judge is told it is not held, never shown something else. Any other failure is thrown.

import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const DIRECTORY = "fluxiq-evidence-";
const OF_PROCESS = /^fluxiq-evidence-(\d+)-/u;
const CIPHER = "aes-256-gcm";
const NONCE_BYTES = 12;
const TAG_BYTES = 16;

export class AutomationStudioAnswerFirstSealedFiles {
  private static directory: string | undefined;
  private readonly key = randomBytes(32);
  private readonly turns = new Map<string, Promise<void>>();

  /** Writes `text` under `name`, in place of what is there. Rejects where it could not be written. */
  async write(name: string, text: string): Promise<void> {
    const file = this.file(name);
    const nonce = randomBytes(NONCE_BYTES);
    const cipher = createCipheriv(CIPHER, this.key, nonce).setAAD(Buffer.from(name));
    const sealed = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
    await this.inTurn(file, () => writeFile(file, Buffer.concat([nonce, cipher.getAuthTag(), sealed]), { mode: 0o600 }));
  }

  /** What `name` holds, or undefined. */
  read(name: string): string | undefined {
    try {
      const held = readFileSync(this.file(name));
      if (held.length < NONCE_BYTES + TAG_BYTES) return undefined;
      const opened = createDecipheriv(CIPHER, this.key, held.subarray(0, NONCE_BYTES)).setAAD(Buffer.from(name)).setAuthTag(held.subarray(NONCE_BYTES, NONCE_BYTES + TAG_BYTES));
      return Buffer.concat([opened.update(held.subarray(NONCE_BYTES + TAG_BYTES)), opened.final()]).toString("utf8");
    } catch (error) {
      if (notGiven(error) || doesNotOpen(error)) return undefined;
      throw error;
    }
  }

  /** Removes `name`, once what was asked of it before is done. */
  async remove(name: string): Promise<void> {
    const file = this.file(name);
    await this.inTurn(file, () => rm(file, { force: true }));
  }

  private async inTurn(file: string, work: () => Promise<void>): Promise<void> {
    const turn = (this.turns.get(file) ?? Promise.resolve()).then(work, work);
    const settled = turn.then(() => undefined, () => undefined);
    this.turns.set(file, settled);
    void settled.then(() => { if (this.turns.get(file) === settled) this.turns.delete(file); });
    await turn;
  }

  /** The file of `name`: its name says nothing of what it holds, and no two services share one. */
  private file(name: string): string {
    return path.join(AutomationStudioAnswerFirstSealedFiles.own(), createHmac("sha256", this.key).update(name).digest("hex"));
  }

  /** The process's own directory, made on first ask. */
  private static own(): string {
    if (this.directory !== undefined) {
      mkdirSync(this.directory, { recursive: true, mode: 0o700 });
      return this.directory;
    }
    for (const name of readdirSync(os.tmpdir())) {
      const pid = OF_PROCESS.exec(name)?.[1];
      if (pid !== undefined && !running(Number(pid))) rm(path.join(os.tmpdir(), name), { recursive: true, force: true }).catch(/* best-effort: what stays is sealed under a key that is gone */ () => undefined);
    }
    const made = mkdtempSync(path.join(os.tmpdir(), `${DIRECTORY}${process.pid}-`));
    process.once("exit", () => rmSync(made, { recursive: true, force: true }));
    this.directory = made;
    return made;
  }
}

/** The machine's files did not give it: it is not there, or not to be had. */
function notGiven(error: unknown): boolean {
  return typeof (error as NodeJS.ErrnoException).syscall === "string";
}

/** What the file holds was not sealed under this key, or was changed since. */
function doesNotOpen(error: unknown): boolean {
  return error instanceof Error && error.message.includes("unable to authenticate data");
}

/** Whether a process of that id runs on this machine. */
function running(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== "ESRCH";
  }
}
