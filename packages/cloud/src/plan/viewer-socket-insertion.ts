import type { PlannedInsertion } from "./types.ts";

/**
 * The cloud browser viewer's socket in every Caddyfile a deployment writes:
 * its own block before the catch-all `handle {`, proxying to Core's internal
 * viewer listener (fluxiq:4779, on the deployment's network only and never
 * published). Skipped once deploy/'s Caddyfile carries the block itself.
 */
export const VIEWER_SOCKET_INSERTION: PlannedInsertion = {
  anchor: "handle {", position: "before", unlessPresent: "/viewer/socket",
  lines: [
    "\t# The cloud browser viewer's socket, on Core's internal viewer listener; never published.",
    "\thandle /api/platform/v1/environments/*/viewer/socket {",
    "\t\treverse_proxy fluxiq:4779 {",
    "\t\t\theader_up X-Forwarded-For {remote_host}",
    "\t\t}",
    "\t}",
    ""
  ]
};
