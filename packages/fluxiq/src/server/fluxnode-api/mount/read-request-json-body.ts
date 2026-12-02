import type { FluxNodeBodyRead } from "../read-fluxnode-json-body.ts";

/** Reads a web-standard request's JSON body, stopping at the size limit instead of buffering what a caller keeps sending. */
export async function readRequestJsonBody(request: Request, limit: number): Promise<FluxNodeBodyRead> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (request.body !== null) {
    const reader = request.body.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > limit) {
          await reader.cancel().catch(/* best-effort: the body is refused either way, unread */ () => undefined);
          return { ok: false, reason: "too_large" };
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
  }
  const text = new TextDecoder().decode(concat(chunks, size));
  if (text.trim() === "") return { ok: true, value: undefined, empty: true };
  try {
    return { ok: true, value: JSON.parse(text) as unknown, empty: false };
  } catch (error) {
    if (error instanceof SyntaxError) return { ok: false, reason: "not_json" };
    throw error;
  }
}

function concat(chunks: readonly Uint8Array[], size: number): Uint8Array {
  const joined = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    joined.set(chunk, at);
    at += chunk.byteLength;
  }
  return joined;
}
