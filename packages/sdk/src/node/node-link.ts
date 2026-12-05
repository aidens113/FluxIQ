// The Node half of `FluxIQ.connect`: the conveniences that resolve to an api-key (the
// credential chain: `FLUXIQ_KEY`, the key file, the profile, `~/.fluxiq`), and the key
// exchange that proves a signing key without sending it. Any other credential is
// handled exactly as the browser-safe entry handles it.

import { parseFluxIQServerConnection } from "@fluxiq/contracts/connection";
import { boundFetch, checkedClientSettings, isSigningKeyText, linkToServer, type FluxIQConnectOptions, type ServerLink } from "../connection/index.ts";
import { SdkError } from "../errors/index.ts";
import { createSession, loadPrivateKeyText, resolveCredential, type ResolvedCredential } from "../keys/index.ts";
import type { ConnectOptions } from "./connect-options.ts";
import { resolveEndpoint } from "./resolve-endpoint.ts";

async function provenLink(url: string, credential: ResolvedCredential | undefined, options: ConnectOptions): Promise<ServerLink> {
  const fetch = boundFetch(options.fetch);
  const session = createSession({ baseUrl: url, credential, fetch });
  await session.headers();
  const link: ServerLink = { url, session, fetch };
  const settings = checkedClientSettings(options.settings);
  if (settings !== undefined) link.settings = settings;
  return link;
}

async function withCredential(options: ConnectOptions & Required<Pick<ConnectOptions, "credential">>, env: NodeJS.ProcessEnv, cwd: string): Promise<ServerLink> {
  if (options.apiKey !== undefined || options.keyFile !== undefined || options.profile !== undefined) {
    throw new SdkError("connection", "Give credential, or apiKey, keyFile or profile, not both.", { hint: "credential names the key outright; the others find one." });
  }
  const { credential } = options;
  const url = resolveEndpoint(options.url, undefined, env, cwd, { allowUnencryptedConnection: options.allowUnencryptedConnection, withApiKey: credential.type === "api-key" });
  if (credential.type !== "api-key" || !isSigningKeyText(credential.key)) {
    const portable: FluxIQConnectOptions = { url, credential };
    if (options.allowUnencryptedConnection !== undefined) portable.allowUnencryptedConnection = options.allowUnencryptedConnection;
    if (options.settings !== undefined) portable.settings = options.settings;
    if (options.fetch !== undefined) portable.fetch = options.fetch;
    return linkToServer(portable);
  }
  const checked = parseFluxIQServerConnection({ credential });
  if (!checked.ok) throw new SdkError("connection", "The api-key credential is not valid.", { issues: checked.issues });
  return provenLink(url, { key: loadPrivateKeyText(credential.key, "the api-key credential"), explicit: true }, options);
}

/**
 * The link `options` describe. A `credential` is used as given, and a signing api-key is proven once here, so a broken
 * key or an unreachable server fails at connect. Without one the chain is walked, and a key it finds is proven the same way.
 */
export async function nodeLink(options: ConnectOptions): Promise<ServerLink> {
  const env = options.env ?? process.env;
  const cwd = options.cwd ?? process.cwd();
  if (options.credential !== undefined) return withCredential({ ...options, credential: options.credential }, env, cwd);
  const chain: { apiKey?: string; keyFile?: string; profile?: string } = {};
  if (options.apiKey !== undefined) chain.apiKey = options.apiKey;
  if (options.keyFile !== undefined) chain.keyFile = options.keyFile;
  if (options.profile !== undefined) chain.profile = options.profile;
  const credential = resolveCredential(chain, { env, cwd });
  return provenLink(resolveEndpoint(options.url, credential, env, cwd, { allowUnencryptedConnection: options.allowUnencryptedConnection }), credential, options);
}
