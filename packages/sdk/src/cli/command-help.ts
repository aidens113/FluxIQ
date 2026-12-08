// What `fluxiq <command> --help` prints: each command's own part of the help.

import { COMPUTE_USAGE } from "./compute-usage.ts";
import { DEV_USAGE } from "./dev-usage.ts";
import { STORAGE_USAGE } from "./storage-usage.ts";

const ENGINE_NOTE = "Needs the engine package (`fluxiq`) in the project; the command runs there.";
const SERVER_FLAGS = "Flags: --url <address>, --profile <name>, --json. The key is found the way FluxIQ.connect() finds it (see `fluxiq help`).";

export const COMMAND_HELP: Readonly<Record<string, string>> = {
  init: [
    "Usage: fluxiq init",
    "",
    "Creates ~/.fluxiq (or the folder FLUXIQ_CONFIG_DIR names) with an owner key pair and a [default] profile.",
    "Nothing is written into the project and nothing secret is printed. Running it again changes nothing that exists."
  ].join("\n"),
  dev: `${DEV_USAGE}\n${ENGINE_NOTE}`,
  storage: `${STORAGE_USAGE}\n${ENGINE_NOTE}`,
  compute: `${COMPUTE_USAGE}\n${ENGINE_NOTE}`,
  runs: ["Usage: fluxiq runs [--name <fluxnode>] [--state <state>] [--limit <n>] [--cursor <cursor>]", "", "Lists runs, newest first.", SERVER_FLAGS].join("\n"),
  inspect: ["Usage: fluxiq inspect <runId> [--events]", "", "Shows one run: its state and result, and with --events its events.", SERVER_FLAGS].join("\n"),
  pin: [
    "Usage: fluxiq pin <name> [--spec-hash <hash>] [--proposal <id>] [--out <file>]",
    "",
    "Pins a FluxNode's learned Flow (or adopts a held proposal) and writes it to fluxiq/pinned/<name>.flow.json, or to --out.",
    SERVER_FLAGS
  ].join("\n"),
  learn: [
    "Usage: fluxiq learn <module> [--node <name>] [--samples <file.json> | --inputs <json>]",
    "",
    "Runs a FluxNode over sample inputs before deployment, so the first real run replays a learned Flow.",
    "The module is a .js or .mjs file that exports FluxNodes made with defineFluxNode. Exit 0 only when every sample was achieved.",
    SERVER_FLAGS
  ].join("\n"),
  help: "Usage: fluxiq help [command]\n\nPrints every command with its flags, or one command's part with `fluxiq <command> --help`."
};
