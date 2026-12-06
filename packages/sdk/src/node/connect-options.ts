// What the Node entry's `FluxIQ.connect` takes: everything the browser-safe one takes,
// plus the Node conveniences that find a key and a server for you.

import type { FluxIQConnectOptions } from "../connection/index.ts";

/**
 * Every field is optional: the credential chain and the local engine are the defaults.
 *
 * - `url`: the server. Default: `FLUXIQ_ENDPOINT`, then the profile's or project's, then the local engine;
 * - `credential`: a server credential (`api-key`, `paired-client`, `panel-session`); given, the chain is not walked;
 * - `apiKey`: the private key itself (PEM text, or `fxkey1.<base64url>`). Prefer `keyFile`, a profile or the environment;
 * - `keyFile`: a private key file;
 * - `profile`: a profile of `~/.fluxiq/credentials`;
 * - `settings`: every client-settable behaviour setting in the registry's nested shape (`FluxIQClientSettings`),
 *   sent with every run as `context.clientSettings`; access-only and server-only settings are refused at connect time;
 * - `fetch`: for tests and proxies, the fetch to use;
 * - `env`, `cwd`: for tests, the environment and working directory the chain reads.
 */
export type ConnectOptions = FluxIQConnectOptions & {
  apiKey?: string;
  keyFile?: string;
  profile?: string;
  env?: NodeJS.ProcessEnv;
  cwd?: string;
};
