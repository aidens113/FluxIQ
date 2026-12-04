import type { ClientGatewayActionResult } from "@fluxiq/contracts/client-gateway";
import type { EnvironmentActionCall } from "@fluxiq/contracts/environment-nodes";
import type { ClientGatewayTraceStateComputedRead, ClientGatewayTraceStateRecordedRead } from "../../../../client-gateway/index.ts";
import type { JsonObject } from "../../../../core/index.ts";
import { environmentActionReply } from "../../views/index.ts";
import { environmentAnswerReading } from "./answer-reading.ts";
import type { EnvironmentWithTrace } from "./environment.ts";

/** A read's answer as the environment computes it from recorded reads (`trace.computeRead`), in the place of the one it came from; `null` where it cannot. */
export function environmentComputedRead(environment: EnvironmentWithTrace, call: EnvironmentActionCall, usable: readonly { read: ClientGatewayTraceStateRecordedRead; params: JsonObject }[]): ClientGatewayTraceStateComputedRead | null {
  const reads = usable.flatMap(({ read, params }) => {
    const result = environment.result(environmentActionReply(read.answer as unknown as ClientGatewayActionResult));
    return result.status === "succeeded" && result.data !== undefined ? [{ read, recorded: { params, data: result.data } }] : [];
  });
  const computed = environment.trace?.computeRead?.(call, reads.map(({ recorded }) => recorded));
  const source = computed === undefined ? undefined : reads[computed.from]?.read;
  if (computed === undefined || source === undefined) return null;
  const payload = typeof source.answer.payload === "object" && source.answer.payload !== null ? source.answer.payload : {};
  const answer = { ...source.answer, payload: { ...payload, data: computed.data } };
  return { from: source.entry, answer, rows: environmentAnswerReading(environment, answer, undefined).rows ?? [] };
}
