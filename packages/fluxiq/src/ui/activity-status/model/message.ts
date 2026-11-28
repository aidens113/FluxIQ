/** Long token-shaped runs can contain private keys or internal identifiers. */
const TOKEN_RUN = /[A-Za-z0-9+/_=-]{20,}/gu;
const PRIVATE_KEY = /PRIVATE KEY/u;

/** A model's human message only; user text, captured values and structured outcomes stay outside this boundary. */
export function modelMessageText(value: unknown): string | undefined {
  if (typeof value !== "string" || PRIVATE_KEY.test(value)) return undefined;
  const text = value
    .replace(TOKEN_RUN, (run) => run.length >= 32 || (/[0-9]/u.test(run) && /[A-Za-z]/u.test(run)) ? "…" : run)
    .replace(/\s*\u2014+\s*/gu, ", ")
    .replace(/\s+/gu, " ")
    .trim();
  return text || undefined;
}
