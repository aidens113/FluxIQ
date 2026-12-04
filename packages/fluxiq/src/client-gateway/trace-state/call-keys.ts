// A recording's calls by what they are: equal keys are the same call. A domain with a
// comparison of its own (`sameCall`) is asked of each call against the earlier ones of its
// group, the latest first, because the same thing can go by one handle in one view and by
// another in the next, and one handle can name two things. A call that is the same as an
// earlier one takes its key; any other has one of its own. Without one, a key is the domain's
// canonical key. A call's group (`callGroup`) is beside its key.

import { clientGatewayTraceStateLastOf } from "./last-of.ts";
import type { ClientGatewayTraceStateCallKind, ClientGatewayTraceStateDomain, ClientGatewayTraceStateRecordedCall } from "./types.ts";

export function clientGatewayTraceStateCallKeys(calls: readonly ClientGatewayTraceStateRecordedCall[], kinds: readonly ClientGatewayTraceStateCallKind[], domain: ClientGatewayTraceStateDomain): readonly { readonly key: string; readonly group: string }[] {
  if (domain.sameCall === undefined) {
    return calls.map((call) => {
      const key = domain.canonicalKey(call.operation, call.before);
      return { key, group: key };
    });
  }
  const out: { key: string; group: string }[] = [];
  const earlier = new Map<string, number[]>();
  for (const [index, call] of calls.entries()) {
    const command = { operation: call.operation, sight: call.before ?? null };
    const group = domain.callGroup?.(command) ?? "";
    const grouped = `${kinds[index]!}\n${group}`;
    const others = earlier.get(grouped) ?? [];
    earlier.set(grouped, others);
    const same = clientGatewayTraceStateLastOf(others, (other) => domain.sameCall!(command, calls[other]!));
    out.push({ group, key: same === undefined ? `${index}:${domain.canonicalKey(call.operation, call.before)}` : out[same]!.key });
    others.push(index);
  }
  return out;
}
