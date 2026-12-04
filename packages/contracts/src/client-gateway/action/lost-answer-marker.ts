import { CLIENT_GATEWAY_LOST_ANSWER_MARKERS, type ClientGatewayLostAnswerMarker } from "./lost-answer-markers.ts";

/** The lost-answer marker a result's payload carries, or nothing. */
export function clientGatewayLostAnswerMarker(payload: unknown): ClientGatewayLostAnswerMarker | undefined {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) return undefined;
  const status = (payload as { status?: unknown }).status;
  return CLIENT_GATEWAY_LOST_ANSWER_MARKERS.find((marker) => marker === status);
}
