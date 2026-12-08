// What `fluxiq help` prints. The same text comes from the SDK's bin and the engine's.

import { COMMAND_HELP } from "./command-help.ts";

const ORDER = ["init", "dev", "storage", "compute", "runs", "inspect", "pin", "learn"] as const;

export const HELP_TEXT = `fluxiq: the FluxIQ command line

  fluxiq init                          Create ~/.fluxiq with an owner key pair (nothing is written into the project)
  fluxiq dev [flags]                   Start the local engine (needs the engine package, \`fluxiq\`)
  fluxiq storage <step> [flags]        Inspect, set up, migrate or roll back a data directory's storage (needs the engine package)
  fluxiq compute join <address>        Join this machine to a FluxIQ server as a compute host (needs the engine package and Docker)
  fluxiq runs [--name n] [--state s] [--settings]
                                       List runs, newest first, and with --settings each run's recorded settings
  fluxiq inspect <runId> [--events]    Show one run: state, result, settings, and with --events its events
  fluxiq pin <name> [--proposal id] [--out file]
                                       Pin a FluxNode's learned Flow (or adopt a held proposal) and write it to fluxiq/pinned/<name>.flow.json
  fluxiq learn <module> --samples f    Run a FluxNode over sample inputs before deployment
  fluxiq help                          This text; \`fluxiq <command> --help\` prints one command's part

Flags for every command that calls the engine: --url <address>, --profile <name>, --json.
The key is found the way FluxIQ.connect() finds it: FLUXIQ_KEY, FLUXIQ_KEY_FILE, FLUXIQ_KEY_PROFILE,
then the [default] profile in ~/.fluxiq/credentials, otherwise no key (a local engine in open mode).
FLUXIQ_ENDPOINT names the engine to call; FLUXIQ_CONFIG_DIR moves ~/.fluxiq.

${ORDER.map((name) => `fluxiq ${name}\n\n${COMMAND_HELP[name]!}`).join("\n\n")}
`;
