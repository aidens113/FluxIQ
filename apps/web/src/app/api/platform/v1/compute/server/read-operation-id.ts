const OPERATION_ID = /^[A-Za-z0-9._:-]{8,128}$/u;

/** The request's idempotency key, or null when it sends none or one that is not 8 to 128 plain characters. */
export function readOperationId(request: Request): string | null {
  const value = request.headers.get("idempotency-key");
  return value !== null && OPERATION_ID.test(value) ? value : null;
}
