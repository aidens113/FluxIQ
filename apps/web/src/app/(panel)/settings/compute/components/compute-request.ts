import { ComputeRequestError } from "./compute-request-error";

const BASE = "/api/platform/v1/compute";

/** A new idempotency key for one mutation; the same key sent again finishes the same operation. */
export function newOperationKey(): string {
  return `panel-${crypto.randomUUID()}`;
}

/**
 * One call to the compute routes. A mutation sends `key` as its `Idempotency-Key`; a read sends none.
 * A failure throws a `ComputeRequestError` carrying the route's sentence.
 */
export async function computeRequest<T>(method: "GET" | "POST" | "PUT" | "DELETE", path: string, options: { body?: unknown; key?: string; signal?: AbortSignal } = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) headers["content-type"] = "application/json";
  if (options.key !== undefined) headers["idempotency-key"] = options.key;
  let response: Response;
  try {
    response = await fetch(`${BASE}${path}`, { method, headers, ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }), ...(options.signal === undefined ? {} : { signal: options.signal }), cache: "no-store" });
  } catch (error) {
    if (options.signal?.aborted) throw error;
    throw new ComputeRequestError(0, "compute.unreachable", "The panel could not be reached. Check your connection and try again.");
  }
  let parsed: Record<string, unknown> | null = null;
  try {
    parsed = await response.json() as Record<string, unknown>;
  } catch {
    parsed = null;
  }
  if (!response.ok || parsed === null || parsed.ok !== true) {
    const code = typeof parsed?.code === "string" ? parsed.code : "compute.failed";
    const message = typeof parsed?.error === "string" ? parsed.error : "That could not be done. Try again.";
    throw new ComputeRequestError(response.status, code, message);
  }
  return parsed as T;
}
