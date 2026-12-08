import { refused } from "./answer";
import type { ComputeRouteAnswer } from "./types";

const MAX_BODY_BYTES = 32 * 1024;

export type ComputeBodyRead = { ok: true; body: Record<string, unknown> } | { ok: false; answer: ComputeRouteAnswer };

/** The request's JSON object, read with a size limit; an empty body is `{}`. */
export async function readJsonBody(request: Request): Promise<ComputeBodyRead> {
  const bad = (): ComputeBodyRead => ({ ok: false, answer: refused(400, "compute.invalid_request", "Send a JSON object.") });
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return { ok: false, answer: refused(413, "compute.too_large", "That request is too large.") };
  let text: string;
  try {
    text = await request.text();
  } catch {
    return bad();
  }
  if (text.length > MAX_BODY_BYTES) return { ok: false, answer: refused(413, "compute.too_large", "That request is too large.") };
  if (text.trim() === "") return { ok: true, body: {} };
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? { ok: true, body: parsed as Record<string, unknown> } : bad();
  } catch {
    return bad();
  }
}
