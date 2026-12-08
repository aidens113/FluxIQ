import { answer } from "../answer";
import { invalid } from "../invalid";
import { isId } from "../is-id";
import type { ComputeRouteAnswer, ComputeRouteDeps } from "../types";

const WHOLE = (value: unknown, max: number): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 1 && value <= max;

/**
 * Makes an enrolment token for a pool (`{ poolId, uses?, expiresInMinutes? }`). The answer is the one time the
 * token is shown, with the two commands that do not contain it; they are built from named fields, so nothing
 * else the service returned can leak through.
 */
export async function createToken(deps: ComputeRouteDeps, body: Record<string, unknown>): Promise<ComputeRouteAnswer> {
  if (!isId(body.poolId)) return invalid("Name the pool the host will join.");
  if (body.uses !== undefined && !WHOLE(body.uses, 1000)) return invalid("`uses` is a whole number from 1 to 1000.");
  if (body.expiresInMinutes !== undefined && !WHOLE(body.expiresInMinutes, 7 * 24 * 60)) return invalid("`expiresInMinutes` is a whole number of minutes, up to a week.");
  const made = await deps.service.createToken(deps.scope, {
    poolId: body.poolId,
    ...(body.uses === undefined ? {} : { uses: body.uses }),
    ...(body.expiresInMinutes === undefined ? {} : { expiresInMinutes: body.expiresInMinutes }),
    createdBy: deps.userId,
    operationId: deps.operationId
  });
  return answer({ tokenId: made.tokenId, token: made.token, expiresAtMs: made.expiresAtMs, usesLeft: made.usesLeft, command: made.command, dockerCommand: made.dockerCommand });
}
