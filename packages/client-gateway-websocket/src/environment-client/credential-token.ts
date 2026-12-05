import type { FluxIQServerConnection } from "@fluxiq/contracts/connection";
import { EnvironmentClientError } from "./error.ts";

/**
 * The token a hello carries for a connection's credential, or nothing when the
 * hello carries none. The gateway's hello has one credential field, `token`:
 * a paired client's token rides in it, a panel session rides the socket's own
 * session cookies and puts nothing in the hello, and no credential asks to be
 * paired. An API key has no field to travel in today, so it is refused here
 * instead of being sent where the gateway would not read it.
 */
export function environmentClientCredentialToken(connection: FluxIQServerConnection): string | undefined {
  const credential = connection.credential;
  if (credential === undefined || credential.type === "panel-session") return undefined;
  if (credential.type === "paired-client") return credential.token;
  throw new EnvironmentClientError("environment_client.credential_unsupported", "the client gateway's hello cannot carry an API key yet; use a paired-client token or a panel session.");
}
