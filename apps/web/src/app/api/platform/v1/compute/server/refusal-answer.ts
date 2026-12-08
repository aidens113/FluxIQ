import { ComputeRefusal } from "fluxiq/platform";
import type { ComputeRefusalCode } from "fluxiq/platform";
import { refused } from "./answer";
import type { ComputeRouteAnswer } from "./types";

const STATUS: Record<ComputeRefusalCode, number> = {
  "invalid-request": 400,
  "not-found": 404,
  "token-invalid": 400,
  "proof-invalid": 400,
  "host-revoked": 409,
  "host-suspect": 409,
  "credential-invalid": 400,
  "protocol-mismatch": 400,
  "operation-reused": 409,
  "pool-in-use": 409,
  "pool-from-file": 409,
  "account-in-use": 409,
  "no-room-reserved": 409,
  "host-offline": 409,
  "image-not-signed": 409,
  "not-allowed": 403
};

/**
 * The answer for a refused operation, or null for anything that is not a refusal (a failure of the service: the
 * route answers 503 and the operation can be repeated with the same idempotency key). The refusal's sentence is
 * written for the person and carries no secret, so it is passed on.
 */
export function refusalAnswer(error: unknown): ComputeRouteAnswer | null {
  if (!(error instanceof ComputeRefusal)) return null;
  return refused(STATUS[error.code] ?? 400, `compute.${error.code.replace(/-/gu, "_")}`, error.message === error.code ? "That could not be done." : error.message);
}
