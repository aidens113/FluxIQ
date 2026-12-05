// How each credential type authenticates a call, without signing anything: open mode,
// a bearer token, or the panel's cookie. A signing key is refused here; the Node entry
// proves it by the key exchange before it reaches this point.

import type { FluxIQServerCredential } from "@fluxiq/contracts/connection";
import { SdkError } from "../errors/index.ts";
import { createBearerSession, createOpenSession, type Session } from "../session/index.ts";
import { isSigningKeyText } from "./is-signing-key-text.ts";

const HEADER_TOKEN = /^[\x21-\x7E]+$/u;

/** The session for `credential`, and `include` credentials for the panel session. */
export function credentialSession(credential: FluxIQServerCredential | undefined): { session: Session; credentials?: RequestCredentials } {
  if (credential === undefined) return { session: createOpenSession() };
  if (credential.type === "panel-session") return { session: createOpenSession(), credentials: "include" };
  if (credential.type === "paired-client") return { session: createBearerSession(credential.token) };
  if (isSigningKeyText(credential.key)) {
    throw new SdkError("key_unreadable", "This api-key is a signing key (PEM, or fxkey1.), which proves itself by signing and is never sent. The browser-safe entry does not sign.", {
      hint: "Connect from Node with `@fluxiq/sdk`, which proves the key by the key exchange. In a web page use a paired-client token or the panel session; never put a private key in a page."
    });
  }
  const key = credential.key.trim();
  if (!HEADER_TOKEN.test(key)) throw new SdkError("key_unreadable", "This api-key holds spaces or characters an Authorization header cannot carry.", { hint: "Give the key exactly as it was issued." });
  return { session: createBearerSession(key) };
}
