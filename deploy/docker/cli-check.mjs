// node deploy/cli-check.mjs <path to the fluxiq bin>
//
// Fails the image build unless the operator's `fluxiq` command runs from the
// image's own files: `fluxiq storage --help` and `fluxiq backup --help` must
// each exit 0 and print their usage. The panel never imports the command, so
// it reaches the standalone output only through next.config.ts's trace
// includes, which Next copies without tracing further; a file they miss shows
// here as a load error, at build time, instead of on the day an operator needs
// a backup. Nothing is read or written: `--help` touches no data root.

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";

const bin = process.argv[2];
if (!bin || !existsSync(bin)) {
  console.error(`cli-check: the fluxiq bin ${bin ?? "(not named)"} is not in the image.`);
  process.exit(1);
}

const COMMANDS = [
  { args: ["storage", "--help"], usage: "fluxiq storage" },
  { args: ["backup", "--help"], usage: "Usage: fluxiq backup" },
  { args: ["export", "--help"], usage: "Usage: fluxiq export" }
];

let failed = false;
for (const { args, usage } of COMMANDS) {
  const run = spawnSync(process.execPath, [bin, ...args], { encoding: "utf8", env: { ...process.env, FLUXIQ_ROOT: "" } });
  const shown = `fluxiq ${args.join(" ")}`;
  if (run.error) {
    console.error(`cli-check: ${shown} could not start: ${run.error.message}`);
    failed = true;
  } else if (run.status !== 0 || !run.stdout.includes(usage)) {
    console.error(`cli-check: ${shown} exited ${run.status ?? run.signal} without its usage.\n${run.stderr}`);
    failed = true;
  } else {
    console.log(`cli-check: ${shown} runs.`);
  }
}
process.exit(failed ? 1 : 0);
