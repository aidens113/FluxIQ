// What an untyped throw's own codes say of the network, where they say anything.
//
// **Two things turn on it.** What a failed call is charged: one whose connection
// was never made was not sent and costs nothing, while one that was lost may have
// been billed (`../charge.ts`). And whose fault a throw that keeps coming back
// the same is: a connection that fails the same way again and again is the model
// service not answering, which is waited for, and never a broken call that waits
// for a person (`../../retry/call.ts`).
//
// Read from codes only -- the error's and its causes', where `fetch failed` and a
// failed connection to several addresses keep the real one -- never from words.

/** Codes of a connection that was never made, so nothing can have been sent. */
const NEVER_CONNECTED: ReadonlySet<string> = new Set([
  "ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "EAI_FAIL", "EHOSTUNREACH", "EHOSTDOWN", "ENETUNREACH", "ENETDOWN", "EADDRNOTAVAIL",
  "UND_ERR_CONNECT_TIMEOUT",
  "CERT_HAS_EXPIRED", "DEPTH_ZERO_SELF_SIGNED_CERT", "SELF_SIGNED_CERT_IN_CHAIN", "UNABLE_TO_GET_ISSUER_CERT_LOCALLY", "UNABLE_TO_VERIFY_LEAF_SIGNATURE", "ERR_TLS_CERT_ALTNAME_INVALID"
]);

/** Codes of a connection that was lost, or that may have been: the request may have been sent. */
const LOST: ReadonlySet<string> = new Set([
  "ECONNRESET", "ECONNABORTED", "EPIPE", "ETIMEDOUT", "ESOCKETTIMEDOUT", "ERR_STREAM_PREMATURE_CLOSE",
  "UND_ERR_SOCKET", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT", "UND_ERR_REQ_CONTENT_LENGTH_MISMATCH", "UND_ERR_RES_CONTENT_LENGTH_MISMATCH"
]);

/** What the throw says of the network: no connection was made, one was lost, or nothing at all. */
export function automationStudioLlmProviderThrowNetwork(error: unknown): "never_connected" | "lost" | undefined {
  let said: "never_connected" | "lost" | undefined;
  try {
    const codes = codesOf(error, new Set());
    if (codes.some((code) => LOST.has(code))) said = "lost";
    else if (codes.some((code) => NEVER_CONNECTED.has(code))) said = "never_connected";
  } catch {
    // best-effort: a value that fights being read says nothing of the network
  }
  return said;
}

function codesOf(error: unknown, seen: Set<unknown>): string[] {
  if (!error || typeof error !== "object" || seen.has(error)) return [];
  seen.add(error);
  const { code, cause, errors } = error as { code?: unknown; cause?: unknown; errors?: unknown };
  return [
    ...(typeof code === "string" ? [code] : []),
    ...codesOf(cause, seen),
    ...(Array.isArray(errors) ? errors.flatMap((each) => codesOf(each, seen)) : [])
  ];
}
