// What the browser-safe `FluxIQ.connect` takes: a server connection (I-8), the client
// settings sent with every run (I-7), and the fetch to use.

import type { FluxIQClientSettings, FluxIQServerConnection } from "@fluxiq/contracts/connection";

/**
 * - `url`, `credential`: the server and how to prove who you are (`FluxIQServerConnection`). No `url` is the
 *   local engine; no `credential` is open mode, which only a local engine accepts;
 * - `settings`: every client-settable behaviour setting in the registry's nested shape (`FluxIQClientSettings`:
 *   options, override groups, and `startingHumanness`), sent with every run this connection starts as
 *   `context.clientSettings`; a run's own `context.clientSettings` wins key by key. Access-only and
 *   server-only settings are refused at connect time;
 * - `fetch`: for tests and proxies, the fetch to use;
 * - `allowUnencryptedConnection`: accept a plain `http://` address on another machine, for a trusted local
 *   network only; the credential then crosses the network in clear. Never with an API key (refused), and
 *   never the default. `https://` and `http://` on this computer need no opt-in.
 */
export type FluxIQConnectOptions = FluxIQServerConnection & {
  allowUnencryptedConnection?: boolean;
  settings?: FluxIQClientSettings;
  fetch?: typeof fetch;
};
