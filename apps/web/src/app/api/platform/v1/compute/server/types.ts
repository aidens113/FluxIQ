import type { ComputeScope, ComputeService } from "fluxiq/platform";

/** What a compute management route's work reaches, resolved for one request after its IAM decision. */
export type ComputeRouteDeps = {
  service: ComputeService;
  /** Whose compute the call acts on; the route decided IAM for exactly this scope. */
  scope: ComputeScope;
  /** The person calling, from the held session, never the request. */
  userId: string;
  /** The idempotency key of a mutation (`Idempotency-Key`); empty on a read. */
  operationId: string;
};

/** A route answer: the status and the JSON body. */
export type ComputeRouteAnswer = { status: number; body: unknown };
