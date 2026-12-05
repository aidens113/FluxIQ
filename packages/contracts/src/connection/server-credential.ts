// How a client proves who it is to a FluxIQ server (interface I-8, t1114): a key, a
// paired client's token, or the panel's own sign-in cookie. One shape for a local
// engine, the hosted service, a self-hosted server and a cloud server alike.

import { z } from "zod";

/** The credential types a client can present. */
export const FLUXIQ_SERVER_CREDENTIAL_TYPES = Object.freeze(["api-key", "paired-client", "panel-session"] as const);

/**
 * - `api-key`: a FluxIQ key. A signing key (PEM, or `fxkey1.<base64url>`) is proven by the
 *   Node SDK's key exchange and never sent; any other key is sent as a bearer key;
 * - `paired-client`: the token a paired client was given, sent as a bearer token;
 * - `panel-session`: the panel's sign-in cookie, which the browser sends itself; no token.
 */
export type FluxIQServerCredential = { type: "api-key"; key: string } | { type: "paired-client"; token: string } | { type: "panel-session" };

const API_KEY_MAX_LENGTH = 16_384;
const TOKEN_MAX_LENGTH = 4096;
/** Visible ASCII only: what an `Authorization` header can carry unchanged. */
const HEADER_TOKEN = /^[\x21-\x7E]+$/u;

/** The credential, each type strict. */
export const fluxIQServerCredentialSchema = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("api-key"),
      key: z
        .string()
        .max(API_KEY_MAX_LENGTH)
        .refine((key) => key.trim() !== "", { message: "Give the key itself; it is empty.", params: { code: "connection.key_empty" } })
    })
    .strict(),
  z
    .object({
      type: z.literal("paired-client"),
      token: z
        .string()
        .max(TOKEN_MAX_LENGTH)
        .refine((token) => HEADER_TOKEN.test(token), { message: "A paired-client token is one word of visible characters, as the pairing gave it.", params: { code: "connection.token_form" } })
    })
    .strict(),
  z.object({ type: z.literal("panel-session") }).strict()
]);
