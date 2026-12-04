import { clientGatewayLostAnswerMarker, type ClientGatewayActionResult } from "@fluxiq/contracts/client-gateway";

/**
 * Whether an answer is one that was lost: its client, its gateway or the
 * environment's reading of it (`status`) says that nobody knows what the call
 * came to.
 */
export function environmentAnswerLost(answer: Pick<ClientGatewayActionResult, "status" | "payload">, status: ClientGatewayActionResult["status"]): boolean {
  return [answer.status, status].some((said) => said === "unknown" || said === "timed_out") || clientGatewayLostAnswerMarker(answer.payload) !== undefined;
}
