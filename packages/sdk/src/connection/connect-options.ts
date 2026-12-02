// What the browser-safe `FluxIQ.connect` takes: a server connection (I-8), the client
// settings sent with every run (I-7), and the fetch to use.

import type { FluxIQClientSettings, FluxIQServerConnection } from "@fluxiq/contracts/connection";

/**
 * - `url`, `credential`: the server and how to prove who you are (`FluxIQServerConnection`). No `url` is the
 *   local engine; no `credential` is open mode, which only a local engine accepts;
 * - `settings`: `recordings` and `offlineEngine`, sent with every run this connection starts as
 *   `context.clientSettings`; a run's own `context.clientSettings` wins field by field;
 * - `fetch`: for tests and proxies, the fetch to use.
 */
export type FluxIQConnectOptions = FluxIQServerConnection & {
  settings?: FluxIQClientSettings;
  fetch?: typeof fetch;
};
