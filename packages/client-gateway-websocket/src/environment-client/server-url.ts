import { EnvironmentClientError } from "./error.ts";
import { ENVIRONMENT_CLIENT_LOCAL_ENGINE_URL } from "./local-engine-url.ts";
import type { FluxIQServerConnection } from "./server-connection.ts";

const LOOPBACK_NAMES: ReadonlySet<string> = new Set(["localhost", "[::1]"]);

/**
 * The address a client connects to: the connection's `url`, or the local
 * engine on this machine. A plain `ws://` address is refused unless it is this
 * machine, because whatever the credential, a token travels on that socket: a
 * paired client's token in its hello, and after pairing the token the server
 * issues, which the client sends again on every reconnect. Over `ws://` to
 * another machine it would cross the network in clear.
 */
export function environmentClientServerUrl(connection: FluxIQServerConnection): string {
  const url = connection.url ?? ENVIRONMENT_CLIENT_LOCAL_ENGINE_URL;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new EnvironmentClientError("environment_client.invalid_url", "the connection's url is not an address; give a ws:// address on this machine or a wss:// address.");
  }
  if (parsed.protocol === "ws:" && !isLoopback(parsed.hostname)) {
    throw new EnvironmentClientError(
      "environment_client.insecure_url",
      "a plain ws:// address may only name this machine (localhost, 127.x.x.x or [::1]); use wss:// for another machine, so its token never crosses the network in clear. A panel-session credential does not avoid this: it carries no cookies except inside the panel's own app, so anywhere else the client pairs and is given a token like any other."
    );
  }
  return url;
}

function isLoopback(hostname: string): boolean {
  const name = hostname.toLowerCase();
  if (LOOPBACK_NAMES.has(name)) return true;
  const octets = name.split(".");
  return octets.length === 4 && octets[0] === "127" && octets.every((octet) => /^\d{1,3}$/u.test(octet) && Number(octet) <= 255);
}
