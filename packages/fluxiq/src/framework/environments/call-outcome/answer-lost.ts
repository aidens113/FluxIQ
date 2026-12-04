import type { ClientGatewayActionResult } from "@fluxiq/contracts/client-gateway";

/**
 * Whether an answer is one that was lost: its client, its gateway or the
 * environment's reading of it (`status`) says that nobody knows what the call
 * came to. The gateway has already read a client's `interrupted` as `unknown`
 * (`client-gateway/service/action-result-reading.ts`), since every command an
 * environment sends says whether its act can last.
 */
export function environmentAnswerLost(answer: Pick<ClientGatewayActionResult, "status">, status: ClientGatewayActionResult["status"]): boolean {
  return [answer.status, status].some((said) => said === "unknown" || said === "timed_out");
}
