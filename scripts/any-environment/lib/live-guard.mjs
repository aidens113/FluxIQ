// What stands between the harness and a live run, and the search that shows the key went nowhere.
//
// A live run spends real money, so it starts only for someone who says they are watching it and
// only with the key in the environment. The key's value is never an argument, never written and
// never printed. After a live run, and in a dry run, the harness searches everything it wrote,
// everything it printed and every command line it started for the key's value and fails loudly,
// naming the place and not the value, when it finds it.

import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

/** The name of the environment variable the key is read from. */
export const LIVE_KEY_NAME = "CLAUDE_API_KEY";
/** The model a live run starts on, and stays on, unless the run names another. */
export const LIVE_DEFAULT_MODEL = "claude-sonnet-5-5";

/** Why a live run may not start, in plain words, or `undefined` when it may. */
export function liveRefusal({ watching, environment }) {
  if (!watching) return "A live run spends real money on model calls, so it runs only while someone watches it. Add --i-am-watching when you are, and stay with it: the harness prints one line for each model call and an alert when the model repeats itself.";
  if (!environment[LIVE_KEY_NAME]) return `A live run needs the model key in the environment variable ${LIVE_KEY_NAME}. It is not set. Set it in the shell that starts the harness; never put it on the command line or in a file here.`;
  return undefined;
}

/** Every file under `directory` that holds `text`, as paths. Links are not followed. */
export function filesHolding(directory, text) {
  const wanted = Buffer.from(text, "utf8");
  const found = [];
  const walk = (folder) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const full = path.join(folder, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && readFileSync(full).includes(wanted)) found.push(full);
    }
  };
  walk(directory);
  return found;
}

/**
 * Where the key's value turned up among what the harness wrote (`directory`), printed (`printed`)
 * and started (`commandLines`): a list of places in plain words, empty when it is nowhere.
 */
export function keyPlaces({ environment, directory, printed, commandLines }) {
  const key = environment[LIVE_KEY_NAME];
  if (!key) return [];
  const places = filesHolding(directory, key).map((file) => `the file ${file}`);
  if (printed.some((line) => line.includes(key))) places.push("what the harness printed");
  if (commandLines.some((line) => line.includes(key))) places.push("the command line of a process the harness started");
  return places;
}
