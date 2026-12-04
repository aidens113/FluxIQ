// What the two situations on the order desk share: a run made outside the harness's own rows, a
// search of everything a stage wrote for a text that must be in none of it, and waits on the client.
//
// The harness's `run` holds every run to its task's oracle. A run that is meant to end before its
// task is done (one that runs out of budget, one that is refused) has no oracle to pass, so a
// situation makes it here, as a program of its own, and says in a row of its own what it must show.

import { mkdirSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

/**
 * Runs `task` once from a program process and answers what came back, the acts the client performed
 * meanwhile, and the folder the run's model calls and events are in. No row is made.
 */
export async function plainRun(stage, task, name, { inputs, overrides, resume } = {}) {
  const folder = path.join(stage.directory, name);
  mkdirSync(folder, { recursive: true });
  await stage.engine.ask("run.folder", { folder });
  const actsBefore = stage.client.acts().length;
  const program = stage.startProgram();
  try {
    await program.next("program.started");
    const outcome = await program.ask("run", { world: stage.world, task: task.name, inputs, folder, overrides, resume }, Infinity);
    return { outcome, acts: stage.client.acts().slice(actsBefore), folder };
  } finally {
    await program.stop();
    await stage.engine.ask("run.folder", {});
  }
}

/** Every file under `directory`, at any depth. */
function filesUnder(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const at = path.join(directory, entry.name);
    return entry.isDirectory() ? filesUnder(at) : [at];
  });
}

/**
 * The files under `directory` that hold `text`, each as its path from `directory`: as it is written,
 * in UTF-16, in base64, in hex, or with its characters escaped for an address. Nothing of the text
 * is answered, only where it was found and in which form, and which files could not be read.
 * Stop the engine and the client first: a running process keeps some of its files to itself.
 */
export function filesHolding(directory, text) {
  const forms = {
    "as written": Buffer.from(text, "utf8"),
    "in UTF-16": Buffer.from(text, "utf16le"),
    "in base64": Buffer.from(Buffer.from(text, "utf8").toString("base64").replace(/=+$/u, ""), "utf8"),
    "in hex": Buffer.from(Buffer.from(text, "utf8").toString("hex"), "utf8"),
    "escaped for an address": Buffer.from(encodeURIComponent(text), "utf8")
  };
  const found = [];
  const unread = [];
  const files = filesUnder(directory);
  for (const file of files) {
    let bytes;
    try {
      bytes = readFileSync(file);
    } catch (error) {
      unread.push(`${path.relative(directory, file)} (${error.code ?? error.message})`);
      continue;
    }
    const lower = Buffer.from(bytes.toString("latin1").toLowerCase(), "latin1");
    for (const [form, needle] of Object.entries(forms)) {
      if (bytes.includes(needle) || (form === "in hex" && lower.includes(needle))) found.push(`${path.relative(directory, file)} (${form})`);
    }
  }
  return { found: [...new Set(found)], unread, searched: files.length };
}

/** Waits until `holds()` answers true, asking again every tenth of a second, and says what it waited for when it never does. */
export async function until(what, holds, withinMs = 120_000) {
  const end = Date.now() + withinMs;
  for (;;) {
    if (await holds()) return;
    if (Date.now() > end) throw new Error(`Waited ${withinMs} ms for ${what}, and it did not happen.`);
    await delay(100);
  }
}
