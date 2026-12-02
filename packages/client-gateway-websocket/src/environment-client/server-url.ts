import type { FluxIQServerConnection } from "@fluxiq/contracts/connection";
import { EnvironmentClientError } from "./error.ts";
import { ENVIRONMENT_CLIENT_LOCAL_ENGINE_URL } from "./local-engine-url.ts";

/** The encrypted schemes, allowed to any machine, and the socket scheme each is opened as. */
const ENCRYPTED: Readonly<Record<string, string>> = { "wss:": "wss:", "https:": "wss:" };
/** The plain schemes, allowed only to this machine, and the socket scheme each is opened as. */
const PLAIN: Readonly<Record<string, string>> = { "ws:": "ws:", "http:": "ws:" };

/**
 * The address a client connects to: the connection's `url`, or the local
 * engine on this machine. Whatever the credential, a token travels on that
 * socket: a paired client's token in its hello, and after pairing the token the
 * server issues, which the client sends again on every reconnect. So:
 *
 * - `wss:` (or `https:`, opened as `wss:`) may name any machine;
 * - `ws:` (or `http:`, opened as `ws:`) may name this machine: an address
 *   in 127.0.0.0/8, `[::1]`, or exactly `localhost`. The machine is judged
 *   after the address is read the standard way, so a user name in front of it,
 *   a trailing dot, a longer name that starts like one of these, or another
 *   spelling of a different address never passes;
 * - `ws:` or `http:` to another machine only when the caller opts in with
 *   `allowUnencryptedConnection: true`, and never with an API key. The token
 *   then crosses the network in clear, so it is for a trusted local network
 *   only. It is never the default;
 * - every other scheme is refused, opted in or not.
 */
export function environmentClientServerUrl(connection: FluxIQServerConnection, options: { allowUnencryptedConnection?: boolean | undefined } = {}): string {
  const url = connection.url ?? ENVIRONMENT_CLIENT_LOCAL_ENGINE_URL;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new EnvironmentClientError("environment_client.invalid_url", "the connection's url is not an address; give a ws:// address on this machine or a wss:// address.");
  }
  const encrypted = ENCRYPTED[parsed.protocol];
  const plain = PLAIN[parsed.protocol];
  if (encrypted === undefined && plain === undefined) {
    throw new EnvironmentClientError("environment_client.unsupported_url", "the connection's url must be a wss:// address, or a ws:// address on this machine.");
  }
  const optedIn = options.allowUnencryptedConnection === true && connection.credential?.kind !== "api-key";
  if (plain !== undefined && !isLoopback(parsed.hostname) && !optedIn) {
    if (options.allowUnencryptedConnection === true) {
      throw new EnvironmentClientError(
        "environment_client.insecure_url",
        "allowUnencryptedConnection is never allowed with an API key: the key would cross the network in clear. Use a wss:// address for another machine, or a ws:// address on this machine."
      );
    }
    throw new EnvironmentClientError(
      "environment_client.insecure_url",
      "a plain ws:// or http:// address may only name this machine (localhost, 127.x.x.x or [::1]); use wss:// for another machine, so its token never crosses the network in clear. A panel-session credential does not avoid this: it carries no cookies except inside the panel's own app, so anywhere else the client pairs and is given a token like any other."
    );
  }
  const socketScheme = encrypted ?? plain!;
  if (parsed.protocol === socketScheme) return url;
  parsed.protocol = socketScheme;
  return parsed.href;
}

function isLoopback(hostname: string): boolean {
  if (hostname === "localhost" || hostname === "[::1]") return true;
  const octets = hostname.split(".");
  return octets.length === 4 && octets[0] === "127" && octets.every((octet) => /^\d{1,3}$/u.test(octet) && Number(octet) <= 255);
}
