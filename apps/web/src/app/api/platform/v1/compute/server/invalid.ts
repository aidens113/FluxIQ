import { refused } from "./answer";
import type { ComputeRouteAnswer } from "./types";

/** The answer for a request that does not say what it needs to. */
export function invalid(message: string): ComputeRouteAnswer {
  return refused(400, "compute.invalid_request", message);
}
