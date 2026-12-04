import type { AutomationStudioFailureRecord } from "@fluxiq/contracts/automation";

/**
 * What a command whose answer was lost is read as, whether its act can last or
 * not and whatever its client said beside it: nobody can say what it did, so it
 * is neither done nor undone until somebody looks, and it is not retried by its
 * record.
 */
export function clientGatewayLostAnswerFailure(code: string = "client_gateway.answer_lost"): AutomationStudioFailureRecord {
  return { category: "ambiguous_or_unknown", code, retryable: false, stage: "execution", effect: "ambiguous" };
}
