import type { HandOffRefusal } from "./types.ts";

/** Credentials written before the host, as in `https://name:secret@host/`, an empty name included. */
const CREDENTIALS = /^[A-Za-z][A-Za-z0-9+.-]*:\/\/[^/?#]*@/u;

/** The only hosts plain http may name, and only on a local engine. */
const LOCAL_HTTP_HOSTS: ReadonlySet<string> = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** A URL that passed the text rules, with its hostname bare (no IPv6 brackets). */
export type HandOffCheckedUrl = { ok: true; url: URL; hostname: string } | { ok: false; refusal: HandOffRefusal };

/**
 * The rules a developer's endpoint must meet before it is resolved: it parses, it carries no
 * credentials, and it is https. Plain http is allowed only for `localhost`, `127.0.0.1` and
 * `[::1]`, and only when `local` (a local engine).
 *
 * This is the one place the hand-off handler parses a URL, with the same WHATWG parser the
 * connection uses, so what is checked is what is reached.
 */
export function checkHandOffUrl(text: string, local: boolean): HandOffCheckedUrl {
  if (!URL.canParse(text)) return { ok: false, refusal: { code: "endpoint.bad_url", reason: "The handler's endpoint is not a valid URL." } };
  const url = new URL(text);
  // The serialized form carries any credentials the parser read, however they were spelled.
  if (CREDENTIALS.test(text) || CREDENTIALS.test(url.href)) {
    return { ok: false, refusal: { code: "endpoint.credentials_refused", reason: "The handler's endpoint carries credentials; the request is signed instead." } };
  }
  const hostname = url.hostname.startsWith("[") ? url.hostname.slice(1, -1) : url.hostname;
  if (url.protocol === "https:") return { ok: true, url, hostname };
  if (url.protocol === "http:" && local && LOCAL_HTTP_HOSTS.has(url.hostname)) return { ok: true, url, hostname };
  const reason = url.protocol === "http:" ? "Plain http is allowed only for localhost on a local engine; use https." : `Only https endpoints are allowed, not ${url.protocol.slice(0, -1)}.`;
  return { ok: false, refusal: { code: "endpoint.scheme_refused", reason } };
}
