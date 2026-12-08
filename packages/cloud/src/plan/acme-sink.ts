import type { PlannedInsertion } from "./types.ts";

/** The rehearsal's global options naming Pebble in deploy/'s Caddyfile; their values come from the env file. */
const CADDYFILE_INSERTIONS: readonly PlannedInsertion[] = [
  { anchor: "email {$ACME_EMAIL}", position: "after", lines: ["\tacme_ca {$FLUXIQ_ACME_CA}", "\tacme_ca_root {$FLUXIQ_ACME_CA_ROOT}"] }
];

/**
 * The rehearsal's ACME authority (`sinks.acme`): Pebble, Let's Encrypt's
 * test server, on the edge network. Caddy asks it for the site's certificate
 * exactly as it asks Let's Encrypt in production, through the global options
 * `acme_ca` and `acme_ca_root` (Pebble's own TLS root, which the image ships
 * and a labelled volume shares with Caddy). Pebble checks the HTTP challenge
 * at the site's name, which Docker's own DNS answers with Caddy's address on
 * the edge network. Its issuing root is new on every start, so `up` exports
 * it from Pebble's management port (`rootsUrl`) for clients to pin.
 */
export const ACME_SINK = {
  /** The Pebble configuration, bundle-relative. */
  configFile: "acme/pebble-config.json",
  /** The volume (without the project prefix) holding Pebble's own TLS root, from its image; mounted read-only into Caddy. */
  certsVolume: "pebble-certs",
  /** That root's file name inside the volume. */
  caRootInVolume: "pebble.minica.pem",
  directoryUrl: "https://pebble:14000/dir",
  rootsUrl: "https://pebble:15000/roots/0",
  /** Where Caddy reads Pebble's TLS root. */
  caddyCaRoot: "/etc/caddy/pebble/pebble.minica.pem",
  caddyfileInsertions: CADDYFILE_INSERTIONS
} as const;
