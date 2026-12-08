/** `fluxiq export`'s help text. */
export const EXPORT_USAGE = [
  "Usage: fluxiq export account --account <id> --out <file> [--root <dir>]",
  "",
  "Writes one account's own data as JSON: its profile and memberships, and for each workspace it",
  "owns its provider keys by name, its projects, Flows and every run's datasets. Never a key value,",
  "a credential or a session. Holds the root as a server does, so it is refused while a server",
  "serves it.",
  "  --root  The data root (the folder that holds .fluxiq). Default: FLUXIQ_ROOT",
  "Prints a summary as JSON, with \"code\" on failure. Exit: 0 done, 1 refused or failed, 2 usage."
].join("\n");
