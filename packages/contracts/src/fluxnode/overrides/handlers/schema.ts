// The one validation of the `handlers` setting (I4): by handler id, a registration as `types.ts`
// declares it, or `{ use: "off" }` to drop a lower layer's entry of that id.
//
// Browser-safe (zod and the global `URL` only), so the SDK, the panel and the server check a value
// against the same rule. What reaching the address takes on the server -- refusing private and
// link-local addresses, pinning the checked one -- is the HTTP handler's, not this shape's.

import { z } from "zod";
import { needHandlerDeadlineMsSchema } from "./deadline-ms-schema.ts";
import type { NeedHandlerRegistration, NeedKind } from "./types.ts";

/** Every need kind once; `satisfies` fails the build when `NeedKind` gains one this list lacks. */
const KIND_SET = { person_check: true, sign_in: true, permission: true } satisfies Record<NeedKind, true>;
const KINDS = Object.keys(KIND_SET) as [NeedKind, ...NeedKind[]];

/** Short enough that `handler:<id>` still fits an actor id; `person` is the person, never an entry. */
const HANDLER_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u;
/** A stored secret's name, never the secret. */
const SECRET_REF = /^[A-Za-z0-9_][A-Za-z0-9._:-]{0,127}$/u;
/** Credentials written before the host, as in `https://name:secret@host/`. */
const CREDENTIALS = /^[A-Za-z][A-Za-z0-9+.-]*:\/\/[^/?#]*@/u;
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(["localhost", "127.0.0.1", "[::1]"]);

function isHandlerAddress(value: string): boolean {
  if (!URL.canParse(value) || CREDENTIALS.test(value)) return false;
  const address = new URL(value);
  if (address.protocol === "https:") return true;
  return address.protocol === "http:" && LOOPBACK_HOSTS.has(address.hostname);
}

const httpRegistration = z
  .object({
    use: z.literal("http"),
    kinds: z
      .array(z.enum(KINDS))
      .min(1)
      .max(KINDS.length)
      .refine((kinds) => new Set(kinds).size === kinds.length, "Name each kind once."),
    url: z.string().max(2048).refine(isHandlerAddress, "An https address with no credentials in it (http only for localhost, 127.0.0.1 or [::1])."),
    secretRef: z.string().regex(SECRET_REF, "The name of a stored secret, such as \"handlers.pager\"; never the secret itself."),
    deadlineMs: needHandlerDeadlineMsSchema,
    order: z.number().int().min(0).max(1_000_000).optional()
  })
  .strict();

const registration = z.discriminatedUnion("use", [httpRegistration, z.object({ use: z.literal("off") }).strict()]);

/**
 * By handler id: `{ use: "http", kinds, url, secretRef, deadlineMs, order? }` or `{ use: "off" }`.
 * An id is letters, digits, ".", "_" and "-", at most 64, and never `person`: the person is always
 * last and cannot be registered or removed.
 */
export const needHandlersSchema = z
  .record(
    z
      .string()
      .regex(HANDLER_ID, "A handler id: a letter or digit, then letters, digits, \".\", \"_\" and \"-\", at most 64.")
      .refine((id) => id !== "person", "\"person\" is the person, who is always last; it is not a handler id."),
    registration
  ) as unknown as z.ZodType<Record<string, NeedHandlerRegistration>>;
