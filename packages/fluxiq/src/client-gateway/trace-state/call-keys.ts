// A recording's calls by what they are: equal keys are the same call. A domain with a
// comparison of its own (`sameCall`) is asked of each call against the earlier ones, in order,
// because the same thing can go by one handle in one view and by another in the next, and one
// handle can name two things. A call that is the same as an earlier one takes its key; any
// other has one of its own. Without one, a key is the domain's canonical key.

import type { ClientGatewayTraceStateCallKind, ClientGatewayTraceStateDomain, ClientGatewayTraceStateRecordedCall } from "./types.ts";

export function clientGatewayTraceStateCallKeys(calls: readonly ClientGatewayTraceStateRecordedCall[], kinds: readonly ClientGatewayTraceStateCallKind[], domain: ClientGatewayTraceStateDomain): readonly string[] {
  const { sameCall } = domain;
  if (sameCall === undefined) return calls.map((call) => domain.canonicalKey(call.operation, call.before));
  const keys: string[] = [];
  for (const [index, call] of calls.entries()) {
    const command = { operation: call.operation, sight: call.before ?? null };
    const earlier = calls.findIndex((other, at) => at < index && kinds[at] === kinds[index] && sameCall(command, other));
    keys.push(earlier === -1 ? `${index}:${domain.canonicalKey(call.operation, call.before)}` : keys[earlier]!);
  }
  return keys;
}
