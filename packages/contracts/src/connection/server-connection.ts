// Where a client connects and with what credential (interface I-8, t1114). Every client
// (the SDK, the chat wrapper, the panel chat, the extension) reaches a FluxIQ server
// through this one shape, whatever kind of server it is.

import { z } from "zod";
import { isSecureOrLoopbackUrl } from "../platform/index.ts";
import { fluxIQServerCredentialSchema, type FluxIQServerCredential } from "./server-credential.ts";

/**
 * - `url`: the server's address: `https://` anywhere, or `http://` on this computer
 *   (`localhost`, `127.0.0.1`, `[::1]`). Only its origin is used. Omitted, the local
 *   engine, in open mode on loopback;
 * - `credential`: how the client proves who it is. Omitted, open mode, which only a
 *   local engine accepts.
 */
export type FluxIQServerConnection = { url?: string; credential?: FluxIQServerCredential };

/** The connection, strict. */
export const fluxIQServerConnectionSchema = z
  .object({
    url: z
      .string()
      .refine((url) => isSecureOrLoopbackUrl(url, "http"), {
        message: "Give the server's address as https://..., or http://... on this computer (localhost, 127.0.0.1 or [::1]), with no user name, password or #fragment.",
        params: { code: "connection.url" }
      })
      .optional(),
    credential: fluxIQServerCredentialSchema.optional()
  })
  .strict();
