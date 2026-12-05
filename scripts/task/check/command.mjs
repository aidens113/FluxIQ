// The check a task branch passes before it is merged.
//
// By default it is narrow: the structure audit, and a typecheck of only the files the branch changed
// (`scripts/typecheck-changed.mjs`). The user's rule (2026-11-19, again 2026-12-04: "MAKE THEM SMALLER
// OT ONLY ENCOMPASS CHANGED CODE") is at most two full typechecks a day and only targeted ones between
// them, so Core's whole `pnpm check` (every library built and typechecked) runs only when asked for
// with `--full-check`, which is what the twice-a-day sweep does. The tests beside a change are the
// task's own to run before it reaches finish; the sweep finds what a change broke far away.
//
// Output goes to stderr so the calling script's stdout holds only the result a caller reads. The
// environment is inherited unchanged. `shell` is set on Windows because pnpm is a `.cmd` shim there,
// which `spawn` cannot start on its own.

import { spawn } from "node:child_process";
import { checkCommands } from "./commands.mjs";

/** @param {string} root @param {{ full?: boolean }} [options] @returns {Promise<void>} */
export async function runCheck(root, { full = false } = {}) {
  for (const [command, args] of checkCommands(full)) await run(root, command, args);
}

function run(root, command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: root, stdio: ["ignore", 2, 2], shell: process.platform === "win32", windowsHide: true });
    child.once("error", reject);
    child.once("close", (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`"${[command, ...args].join(" ")}" in ${root} exited with ${signal ?? code}`));
    });
  });
}
