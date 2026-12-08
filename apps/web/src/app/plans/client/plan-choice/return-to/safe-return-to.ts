/** Where a person goes when no valid place was named: the plan page. */
export const DEFAULT_RETURN_TO = "/plans";

/**
 * A place to come back to after Checkout, made safe: only a path on this same
 * origin passes, else the plan page. A protocol-relative address (`//host`),
 * an absolute one (`https:`), a `javascript:` one, a backslash (some browsers
 * read `/\host` as `//host`) and control characters are all refused. The
 * answer is the path with its query and fragment, and nothing else.
 */
export function safeReturnTo(value: unknown): string {
  if (typeof value !== "string" || value.length === 0 || value.length > 2048) return DEFAULT_RETURN_TO;
  if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return DEFAULT_RETURN_TO;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(value)) return DEFAULT_RETURN_TO;
  let parsed: URL;
  try {
    parsed = new URL(value, "http://same-origin.invalid");
  } catch {
    return DEFAULT_RETURN_TO;
  }
  if (parsed.origin !== "http://same-origin.invalid") return DEFAULT_RETURN_TO;
  return `${parsed.pathname}${parsed.search}${parsed.hash}`;
}
