import { checkCommands } from "./commands.mjs";

/** A task's pre-merge check as one line of text, for the finish result and its notes. */
export function checkText(full = false) {
  return checkCommands(full).map(([command, args]) => [command, ...args].join(" ")).join(" && ");
}
