// `fluxiq dev`'s usage. The engine writes the same text where it reads these flags
// (`DEV_USAGE`, packages/fluxiq/src/server/cli/dev-arguments.ts); the engine's tests fail
// when the two differ, so change both together.

export const DEV_USAGE = [
  "Usage: fluxiq dev [--data-dir <dir>] [--port <port>] [--gateway-port <port>] [--settings <file>]",
  "",
  "Serves FluxIQ on 127.0.0.1 without the web panel: the program API and the client gateway.",
  "  --data-dir      Where FluxIQ keeps its data. Default: ~/.fluxiq/data",
  "  --port          The program API's port. Default: 3000",
  "  --gateway-port  The client gateway's port. Default: 4777",
  "  --settings      A fluxiq.settings.json with this server's global values, read once",
  "                  at start. Default: the file FLUXIQ_SETTINGS_FILE names, if any",
  "  --browsers      Managed browser hosts to start (0-16). Default: 0",
  "  --browser-host Launcher module (or FLUXIQ_BROWSER_HOST)",
  "  --headless      Run managed browsers without a visible window",
  "  --browser-profile Preserve each host's named profile instead of using a fresh one",
  "The domain host module is loaded from FLUXIQ_HOST_MODULE, as the web panel loads it."
].join("\n");
